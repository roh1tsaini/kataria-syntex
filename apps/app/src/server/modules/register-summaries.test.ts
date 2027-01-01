import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { ChallanRegisterCriteria } from "@kataria-syntex/shared/challan-core";
import { listJobWorkLots } from "./job-work-flow";
import { listChallans } from "./operation-records";
import { listOrderRows } from "./orders";

/**
 * Answers register reads by SQL shape. The generated SQL carries no column
 * aliases for aggregates, so each reply names its columns positionally in
 * the order the select lists them.
 */
function makeMockDb(
  handler: (query: string) => { names: string[]; rows: unknown[][] },
) {
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(String(init?.body ?? "{}"));
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      )
        throw new Error("invalid_test_request");
      const query = body.query;
      queries.push(query);
      const { names, rows } = handler(query);
      return Response.json(
        {
          rows,
          types: names.map((name, index) => ({
            name,
            type: typeof rows[0]?.[index] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "register-summary-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const aggregatesOf = (queries: string[], table: string) =>
  queries.filter(
    (query) =>
      query.includes("count(*)") && query.includes(`from \`${table}\``),
  );

const whereOf = (query: string) => query.slice(query.lastIndexOf(" where "));
const selectOf = (query: string) => query.split(" from ")[0] ?? query;

describe("register summary aggregates", () => {
  test("challans count the whole register and the matching rows in separate WHERE-scoped reads", async () => {
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("'$.totalRows'"))
        return {
          names: ["count", "totalRows", "totalNetKg"],
          rows: [[2, 5, 44.25]],
        };
      if (query.includes("row_number() over"))
        return {
          names: ["type_id", "type_name", "count"],
          rows: [
            ["delivery", "Delivery Challan", 4],
            ["job_work", "Job Work", 3],
          ],
        };
      if (query.includes("count(*)")) return { names: ["total"], rows: [[7]] };
      if (query.includes("limit 51")) return { names: ["id"], rows: [] };
      throw new Error(`Unexpected query: ${query}`);
    });
    const criteria: ChallanRegisterCriteria = {
      company: "c1",
      q: "dc",
      first: "2026-01-01",
      last: "2026-12-31",
      typeId: "delivery",
      challanType: "delivery",
      sort: "date",
      direction: "desc",
    };

    const page = await listChallans(
      db,
      ["challan", "job_work"],
      criteria,
      "s".repeat(43),
    );

    expect(page.records).toEqual([]);
    expect(page.summary).toEqual({
      total: 7,
      count: 2,
      totalRows: 5,
      totalNetKg: 44.25,
      types: [
        { typeId: "delivery", typeName: "Delivery Challan", count: 4 },
        { typeId: "job_work", typeName: "Job Work", count: 3 },
      ],
    });

    const aggregates = aggregatesOf(queries, "operation_records");
    expect(aggregates).toHaveLength(3);
    const matched = aggregates.find((query) => query.includes("'$.totalRows'"));
    expect(whereOf(matched ?? "")).toContain("instr");
    expect(whereOf(matched ?? "")).toContain("'$.challanType'");
    expect(whereOf(matched ?? "")).toContain("in ('challan', 'job_work')");
    // Yarn sent without a challan has no number and stays out of the list.
    expect(whereOf(matched ?? "")).toContain("'$.challanNo')) = 'STRING'");
    expect(selectOf(matched ?? "")).not.toContain("case when");

    const grouped = aggregates.find((query) =>
      query.includes("row_number() over"),
    );
    expect(grouped).toBeDefined();
    expect(grouped).toContain("group by `series_rows`.`type_id`");
    expect(grouped).toContain("order by `date` desc, `id` desc");
    expect(grouped).toContain(
      "json_type(json_extract(`operation_records`.`data`, '$.typeId')) = 'STRING'",
    );
    expect(grouped).toContain("`operation_records`.`deleted_at` is null");
    expect(grouped).toContain("'$.challanNo')) = 'STRING'");
    expect(grouped).toContain("in ('challan', 'job_work')");
    expect(grouped).not.toContain("instr");
    expect(grouped).not.toContain("delivery");
    expect(grouped).not.toContain("2026-01-01");
    expect(grouped).not.toContain("2026-12-31");
    expect(grouped).not.toContain("'$.challanType'");
    expect(grouped).toContain(
      "order by coalesce(max(case when `series_rows`.`rn` = 1 then `series_rows`.`type_name` end), '') asc, `series_rows`.`type_id` asc",
    );
  });

  test("challans scope series counts to job_work when the person sees only job work", async () => {
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("'$.totalRows'"))
        return {
          names: ["count", "totalRows", "totalNetKg"],
          rows: [[1, 2, 10]],
        };
      if (query.includes("row_number() over"))
        return {
          names: ["type_id", "type_name", "count"],
          rows: [["job_work", "Job Work", 1]],
        };
      if (query.includes("count(*)")) return { names: ["total"], rows: [[1]] };
      if (query.includes("limit 51")) return { names: ["id"], rows: [] };
      throw new Error(`Unexpected query: ${query}`);
    });
    const page = await listChallans(
      db,
      ["job_work"],
      { company: "c1", sort: "date", direction: "desc" },
      "s".repeat(43),
    );
    expect(page.summary?.types).toEqual([
      { typeId: "job_work", typeName: "Job Work", count: 1 },
    ]);
    const grouped = queries.find((query) =>
      query.includes("row_number() over"),
    );
    expect(grouped).toContain("in ('job_work')");
  });

  test("the pages after the first count nothing again", async () => {
    const { db, queries } = makeMockDb(() => ({ names: ["id"], rows: [] }));
    const scope = "s".repeat(43);
    const at = { scope, date: "2026-11-01", id: "last" };
    const company = "c1";
    const pages = await Promise.all([
      listChallans(
        db,
        ["challan"],
        { company, sort: "date", direction: "desc" },
        scope,
        at,
      ),
      listJobWorkLots(
        db,
        { company, state: "all", unassigned: false },
        scope,
        at,
      ),
      listOrderRows(
        db,
        { company, sort: "date", direction: "desc" },
        scope,
        at,
      ),
    ]);
    expect(pages.map((page) => page.summary)).toEqual([null, null, null]);
    expect(queries).toHaveLength(3);
  });
});
