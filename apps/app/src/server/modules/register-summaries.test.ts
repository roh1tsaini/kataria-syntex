import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { rawRegisterCriteriaSchema } from "@kataria-syntex/shared/register-page";
import type {
  ChallanRegisterCriteria,
  PackingRegisterCriteria,
} from "@kataria-syntex/shared/packing-challan-core";
import { listOperationRecords } from "./operation-records";
import { listReceiptRegister } from "./raw-material-register";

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
  test("raw material counts the whole register and the matching rows in separate WHERE-scoped reads", async () => {
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("count(distinct"))
        return {
          names: ["count", "knownKg", "unweighedCount", "supplierCount"],
          rows: [[65, 1234.5, 3, 4]],
        };
      if (query.includes("count(*)"))
        return { names: ["total"], rows: [[120]] };
      if (query.includes("limit 51") || query.includes("select distinct"))
        return { names: ["id"], rows: [] };
      throw new Error(`Unexpected query: ${query}`);
    });

    const page = await listReceiptRegister(
      db,
      rawRegisterCriteriaSchema.parse({
        company: "c1",
        q: "lic",
        supplier: "sup-1",
        sort: "date",
        direction: "desc",
      }),
      "s".repeat(43),
    );

    expect(page.entries).toEqual([]);
    expect(page.summary).toEqual({
      total: 120,
      count: 65,
      knownKg: 1234.5,
      unweighedCount: 3,
      supplierCount: 4,
    });

    const aggregates = aggregatesOf(queries, "raw_entries");
    expect(aggregates).toHaveLength(2);
    const total = aggregates.find((query) =>
      /^select count\(\*\) from/is.test(query),
    );
    const matched = aggregates.find((query) => query !== total);
    expect(whereOf(total ?? "")).not.toContain("instr");
    expect(whereOf(matched ?? "")).toContain("instr");
    expect(whereOf(matched ?? "")).toContain("`raw_entries`.`supplier_id`");
    expect(selectOf(matched ?? "")).not.toContain("instr");
  });

  test("packing counts the whole register and the matching rows in separate WHERE-scoped reads", async () => {
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("'$.totalBoxes'"))
        return {
          names: ["count", "totalBoxes", "rejectBoxes", "totalNetKg"],
          rows: [[3, 9, 1, 12.5]],
        };
      if (query.includes("count(*)")) return { names: ["total"], rows: [[7]] };
      if (query.includes("limit 51")) return { names: ["id"], rows: [] };
      throw new Error(`Unexpected query: ${query}`);
    });
    const criteria: PackingRegisterCriteria = {
      company: "c1",
      q: "ks",
      rejectOnly: true,
      sort: "date",
      direction: "desc",
    };

    const page = await listOperationRecords(
      db,
      "packing",
      criteria,
      "s".repeat(43),
    );

    expect(page.records).toEqual([]);
    expect(page.summary).toEqual({
      total: 7,
      count: 3,
      totalBoxes: 9,
      rejectBoxes: 1,
      totalNetKg: 12.5,
    });

    const aggregates = aggregatesOf(queries, "operation_records");
    expect(aggregates).toHaveLength(2);
    const matched = aggregates.find((query) =>
      query.includes("'$.totalBoxes'"),
    );
    expect(whereOf(matched ?? "")).toContain("instr");
    expect(whereOf(matched ?? "")).toContain("'$.rejectBoxes'");
    expect(selectOf(matched ?? "")).not.toContain("case when");
  });

  test("challans count the whole register and the matching rows in separate WHERE-scoped reads", async () => {
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("'$.totalRows'"))
        return {
          names: ["count", "totalRows", "totalNetKg"],
          rows: [[2, 5, 44.25]],
        };
      if (query.includes("count(*)")) return { names: ["total"], rows: [[7]] };
      if (query.includes("limit 51")) return { names: ["id"], rows: [] };
      throw new Error(`Unexpected query: ${query}`);
    });
    const criteria: ChallanRegisterCriteria = {
      company: "c1",
      q: "dc",
      challanType: "delivery",
      sort: "date",
      direction: "desc",
    };

    const page = await listOperationRecords(
      db,
      "challan",
      criteria,
      "s".repeat(43),
    );

    expect(page.records).toEqual([]);
    expect(page.summary).toEqual({
      total: 7,
      count: 2,
      totalRows: 5,
      totalNetKg: 44.25,
    });

    const aggregates = aggregatesOf(queries, "operation_records");
    expect(aggregates).toHaveLength(2);
    const matched = aggregates.find((query) => query.includes("'$.totalRows'"));
    expect(whereOf(matched ?? "")).toContain("instr");
    expect(whereOf(matched ?? "")).toContain("'$.challanType'");
    expect(selectOf(matched ?? "")).not.toContain("case when");
  });
});
