import { describe, expect, test } from "bun:test";
import { Database as Sqlite } from "bun:sqlite";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { sql } from "drizzle-orm";
import { batches } from "../db/schema";
import { rawStockCheck } from "../db/raw-stock-sql";
import { hasAvailableJobStock } from "./job-work";
import { resolveBatchRawStockSummary } from "./raw-stock";

/**
 * The SQL predicates are MySQL text, so these tests run the statement drizzle
 * generates against an in-memory SQLite database (same joins, comparisons and
 * JSON reads) and compare every answer with the shared resolver in JS. The
 * mock TiDB client forwards the real query and its bound values to SQLite.
 */
type BatchSeed = {
  id?: string;
  companyId?: string;
  holderId?: string;
  holderType?: string;
  stage?: string;
  kg?: number | null;
  allocatedKg?: number;
  stockRevision?: number;
  quantityReviewRequired?: number;
  allMaterialMoved?: number;
  deletedAt?: string | null;
  receiptDeleted?: boolean;
  check?: {
    stockRevision: number;
    remainingKg: number;
    allocatedKgAtCheck: number;
  } | null;
};

function sqliteDatabase() {
  const sqlite = new Sqlite(":memory:");
  // MySQL's json_unquote is identity for the numeric evidence values read
  // here; SQLite's json_extract already returns them as numbers.
  (
    sqlite as typeof sqlite & {
      function(name: string, fn: (value: unknown) => unknown): void;
    }
  ).function("json_unquote", (value) => value);
  sqlite.run(`create table \`batches\` (
    \`id\` varchar(36) primary key,
    \`company_id\` varchar(36) not null,
    \`holder_id\` varchar(36) not null,
    \`holder_type\` varchar(10) not null,
    \`stage\` varchar(12) not null,
    \`kg\` real,
    \`allocated_kg\` real not null default 0,
    \`stock_revision\` integer not null default 1,
    \`quantity_review_required\` integer not null default 0,
    \`all_material_moved\` integer not null default 0,
    \`deleted_at\` varchar(24)
  )`);
  sqlite.run(`create table \`raw_entries\` (
    \`id\` varchar(36) primary key,
    \`batch_id\` varchar(36) not null,
    \`deleted_at\` varchar(24)
  )`);
  sqlite.run(`create table \`raw_stock_evidence\` (
    \`id\` varchar(36) primary key,
    \`batch_id\` varchar(36) not null,
    \`kind\` varchar(24) not null,
    \`stock_revision\` integer not null,
    \`evidence\` text not null
  )`);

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
      const args =
        "args" in body ? body.args : "params" in body ? body.params : undefined;
      const params = Array.isArray(args)
        ? (args as (string | number | null)[])
        : [];
      const rows = sqlite.query(query).all(...params) as Record<
        string,
        unknown
      >[];
      const first = rows[0];
      const fields = first ? Object.keys(first) : [];
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) => {
              const value = row[field];
              return value === null || value === undefined
                ? null
                : String(value);
            }),
          ),
          types: fields.map((name) => ({ name, type: "VARCHAR" })),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "raw-stock-sql-test" } },
      );
    },
  });
  return { sqlite, db: drizzle({ client }) };
}

function seed(sqlite: Sqlite, seedRow: BatchSeed) {
  const id = seedRow.id ?? "batch-1";
  sqlite.run(
    "insert into `batches` (`id`, `company_id`, `holder_id`, `holder_type`, `stage`, `kg`, `allocated_kg`, `stock_revision`, `quantity_review_required`, `all_material_moved`, `deleted_at`) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [
      id,
      seedRow.companyId ?? "c1",
      seedRow.holderId ?? "c1",
      seedRow.holderType ?? "factory",
      seedRow.stage ?? "raw",
      seedRow.kg === undefined ? 400 : seedRow.kg,
      seedRow.allocatedKg ?? 100,
      seedRow.stockRevision ?? 2,
      seedRow.quantityReviewRequired ?? 0,
      seedRow.allMaterialMoved ?? 0,
      seedRow.deletedAt ?? null,
    ],
  );
  sqlite.run(
    "insert into `raw_entries` (`id`, `batch_id`, `deleted_at`) values (?, ?, ?)",
    [
      `receipt-${id}`,
      id,
      seedRow.receiptDeleted ? "2026-01-01T00:00:00.000Z" : null,
    ],
  );
  if (seedRow.check)
    sqlite.run(
      "insert into `raw_stock_evidence` (`id`, `batch_id`, `kind`, `stock_revision`, `evidence`) values (?, ?, ?, ?, ?)",
      [
        `check-${id}`,
        id,
        "physical_check",
        seedRow.check.stockRevision,
        JSON.stringify({
          kind: "physical_check",
          remainingKg: seedRow.check.remainingKg,
          allocatedKgAtCheck: seedRow.check.allocatedKgAtCheck,
        }),
      ],
    );
}

const probe = rawStockCheck("probe_check");

async function probeRow(db: ReturnType<typeof sqliteDatabase>["db"]) {
  const [row] = await db
    .select({
      requiresCheck: sql<string>`case when ${probe.requiresCheck} then 1 else 0 end`,
      available: sql<string>`case when ${probe.available} then 1 else 0 end`,
    })
    .from(batches)
    .leftJoin(probe.check, probe.latest(db))
    .limit(1);
  return {
    requiresCheck: Number(row?.requiresCheck ?? 0) === 1,
    available: Number(row?.available ?? 0) === 1,
  };
}

const cases: BatchSeed[] = [
  { kg: 400, allocatedKg: 100 },
  { allMaterialMoved: 1 },
  { quantityReviewRequired: 1 },
  {
    quantityReviewRequired: 1,
    check: { stockRevision: 2, remainingKg: 350, allocatedKgAtCheck: 50 },
  },
  {
    quantityReviewRequired: 1,
    check: { stockRevision: 2, remainingKg: 80, allocatedKgAtCheck: 0 },
  },
  {
    quantityReviewRequired: 1,
    check: { stockRevision: 1, remainingKg: 350, allocatedKgAtCheck: 50 },
  },
  { check: { stockRevision: 3, remainingKg: 350, allocatedKgAtCheck: 50 } },
  { deletedAt: "2026-01-01T00:00:00.000Z" },
  { receiptDeleted: true },
  { holderType: "party", holderId: "party-1" },
  { holderId: "c2" },
  { stage: "packed" },
  { companyId: "c2" },
  { kg: null },
  { kg: null, allMaterialMoved: 1 },
  { allocatedKg: -5 },
  { check: { stockRevision: 2, remainingKg: 350, allocatedKgAtCheck: 150 } },
  { check: { stockRevision: 2, remainingKg: 100, allocatedKgAtCheck: 0 } },
  {
    allMaterialMoved: 1,
    check: { stockRevision: 2, remainingKg: 350, allocatedKgAtCheck: 50 },
  },
  { allocatedKg: 400 },
  { allocatedKg: 450 },
  { check: { stockRevision: 1, remainingKg: 350, allocatedKgAtCheck: 50 } },
  {
    allocatedKg: 0,
    check: { stockRevision: 2, remainingKg: 0, allocatedKgAtCheck: 0 },
  },
  {
    quantityReviewRequired: 1,
    check: { stockRevision: 2, remainingKg: 100, allocatedKgAtCheck: 0 },
  },
  {
    quantityReviewRequired: 1,
    check: { stockRevision: 2, remainingKg: 200, allocatedKgAtCheck: 50 },
  },
];

describe("shared raw stock SQL twin", () => {
  for (const [index, seedRow] of cases.entries()) {
    test(`case ${index + 1} matches the resolver`, async () => {
      const { sqlite, db } = sqliteDatabase();
      seed(sqlite, seedRow);
      const batch = {
        stockRevision: seedRow.stockRevision ?? 2,
        kg: seedRow.kg === undefined ? 400 : seedRow.kg,
        allocatedKg: seedRow.allocatedKg ?? 100,
        allMaterialMoved: seedRow.allMaterialMoved ?? 0,
        quantityReviewRequired: seedRow.quantityReviewRequired ?? 0,
      };
      const check = seedRow.check
        ? {
            id: "check-batch-1",
            remainingKg: seedRow.check.remainingKg,
            allocatedKgAtCheck: seedRow.check.allocatedKgAtCheck,
            stockRevision: seedRow.check.stockRevision,
            userId: "user-1",
            at: "2026-11-07T09:00:00.000Z",
          }
        : null;
      const sqlProbe = await probeRow(db);
      if (batch.allocatedKg < 0) {
        // The shared resolver refuses a negative allocation because its
        // response schema bounds the counter at zero; the SQL twin treats it
        // as needing a check, so no job send can use the batch.
        expect(() => resolveBatchRawStockSummary(batch, check)).toThrow();
        expect(sqlProbe).toEqual({ requiresCheck: true, available: false });
        await expect(hasAvailableJobStock(db, "c1")).resolves.toBe(false);
        return;
      }
      const summary = resolveBatchRawStockSummary(batch, check);
      const expectedAvailable =
        !summary.allMaterialMoved &&
        !summary.requiresCheck &&
        summary.availableKg !== 0;
      const expectedHasStock =
        expectedAvailable &&
        !seedRow.deletedAt &&
        !seedRow.receiptDeleted &&
        (seedRow.holderType ?? "factory") === "factory" &&
        (seedRow.holderId ?? "c1") === "c1" &&
        (seedRow.stage ?? "raw") === "raw" &&
        (seedRow.companyId ?? "c1") === "c1";

      expect(sqlProbe.requiresCheck).toBe(summary.requiresCheck);
      expect(sqlProbe.available).toBe(expectedAvailable);
      await expect(hasAvailableJobStock(db, "c1")).resolves.toBe(
        expectedHasStock,
      );
    });
  }

  test("an empty company has no available job stock", async () => {
    const { db } = sqliteDatabase();
    await expect(hasAvailableJobStock(db, "c1")).resolves.toBe(false);
    expect(await probeRow(db)).toEqual({
      requiresCheck: false,
      available: false,
    });
  });
});
