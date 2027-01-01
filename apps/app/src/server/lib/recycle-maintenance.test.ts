import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { purgeRecycleBin } from "./recycle-maintenance";

const NOW = new Date("2026-12-31T12:00:00.000Z");
const CUTOFF = "2026-12-01T12:00:00.000Z";

/** Answers each table's select with its ids once; every delete finds nothing more. */
function database(expired: Record<string, string[]> = {}) {
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const { query } = JSON.parse(String(init?.body ?? "{}")) as {
        query: string;
      };
      queries.push(query);
      const table = /^select `id` from `([^`]+)`/.exec(query)?.[1] ?? "";
      return Response.json(
        {
          rows: (expired[table] ?? []).map((id) => [id]),
          types: [{ name: "id", type: "VARCHAR" }],
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "recycle-maintenance-test" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const at = (queries: string[], start: string) =>
  queries.findIndex((query) => query.startsWith(start));

describe("emptying the Recycle bin", () => {
  test("a day with nothing expired only looks, and always by the 30 day cutoff", async () => {
    const { db, queries } = database();
    await purgeRecycleBin(db, NOW);
    expect(queries).toHaveLength(8);
    for (const query of queries) {
      expect(query).toContain(`\`deleted_at\` <= '${CUTOFF}'`);
      expect(query).toMatch(/ limit \d+$/);
    }
  });

  test("a challan goes with its lots, returns and lines, itself last", async () => {
    const { db, queries } = database({
      operation_records: ["challan-1"],
      job_work_lots: ["lot-1"],
    });
    expect((await purgeRecycleBin(db, NOW)).challans).toBe(1);
    const record = at(queries, "delete from `operation_records`");
    for (const child of [
      "job_work_returns",
      "job_work_lot_orders",
      "job_work_redyes",
      "job_work_lots",
      "delivery_lines",
      "challan_numbers",
    ]) {
      const index = at(queries, `delete from \`${child}\``);
      expect(index).toBeGreaterThan(-1);
      expect(index).toBeLessThan(record);
    }
    expect(record).toBeLessThan(at(queries, "delete from `orders`"));
  });

  test("a record another one still names is kept", async () => {
    const { db, queries } = database({ parties: ["party-1"] });
    await purgeRecycleBin(db, NOW);
    const find = (start: string) => queries[at(queries, start)] ?? "";
    expect(find("delete from `orders`")).toContain("`job_work_lot_orders`");
    expect(find("delete from `orders`")).toContain("`delivery_lines`");
    expect(find("select `id` from `parties`")).toContain("`job_worker_id`");
    for (const start of ["select `id` from `parties`", "delete from `colors`"])
      expect(find(start)).toContain("instr(`operation_records`.`data`");
    expect(find("delete from `qualities`")).toContain("`color_recipes`");
    // A party's addresses point at it, so they go first.
    expect(at(queries, "delete from `locations`")).toBeLessThan(
      at(queries, "delete from `parties`"),
    );
  });
});
