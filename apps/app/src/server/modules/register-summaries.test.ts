import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type {
  ChallanRegisterCriteria,
  PackingRegisterCriteria,
} from "@kataria-syntex/shared/packing-challan-core";
import { listOperationRecords } from "./operation-records";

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
  test("packing counts the whole register and recomputes matching good-only box totals", async () => {
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("WITH RECURSIVE box_indexes"))
        return {
          names: [
            "record_count",
            "total_boxes",
            "total_gross_kg",
            "total_less_kg",
            "total_net_kg",
            "total_cones",
            "reject_boxes",
            "reject_net_kg",
          ],
          rows: [[3, 8, 14.5, 2, 12.5, 20, 1, 3.25]],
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
    const summary = page.summary as typeof page.summary & {
      totalGrossKg: number;
      totalLessKg: number;
      totalCones: number;
      rejectNetKg: number;
    };
    expect(summary).toEqual({
      total: 7,
      count: 3,
      totalBoxes: 8,
      totalGrossKg: 14.5,
      totalLessKg: 2,
      totalCones: 20,
      rejectBoxes: 1,
      rejectNetKg: 3.25,
      totalNetKg: 12.5,
    });

    const summaryQuery = queries.find((query) =>
      query.includes("WITH RECURSIVE box_indexes"),
    );
    expect(summaryQuery).toBeDefined();
    expect(summaryQuery).toContain("$.boxes[");
    expect(summaryQuery).toContain("isReject");
    expect(summaryQuery).not.toContain("$.totalBoxes");
    expect(summaryQuery).not.toContain("$.totalNetKg");
    expect(summaryQuery).toContain("instr");
    expect(summaryQuery).toContain("'$.rejectBoxes'");
    expect(
      queries.some(
        (query) =>
          query.includes("count(*)") &&
          query.includes("from `operation_records`"),
      ),
    ).toBe(true);
  });

  test("packing net weight sorting reads good box rows instead of stored totals", async () => {
    const { db, queries } = makeMockDb((query) => {
      if (query.includes("WITH RECURSIVE box_indexes"))
        return {
          names: [
            "record_count",
            "total_boxes",
            "total_gross_kg",
            "total_less_kg",
            "total_net_kg",
            "total_cones",
            "reject_boxes",
            "reject_net_kg",
          ],
          rows: [[0, 0, 0, 0, 0, 0, 0, 0]],
        };
      if (query.includes("count(*)")) return { names: ["total"], rows: [[0]] };
      if (query.includes("order by"))
        return { names: ["id", "data"], rows: [] };
      throw new Error(`Unexpected query: ${query}`);
    });
    const criteria: PackingRegisterCriteria = {
      company: "c1",
      q: "",
      sort: "netKg",
      direction: "desc",
    };
    await listOperationRecords(db, "packing", criteria, "s".repeat(43));
    const pageQuery = queries.find((query) => query.includes("order by"));
    expect(pageQuery).toContain("$.boxes[");
    expect(pageQuery).toContain("isReject");
    expect(pageQuery).not.toContain("$.totalNetKg");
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
