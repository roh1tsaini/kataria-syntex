import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { connect } from "@tidbcloud/serverless";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import {
  packingRecordSchema,
  type PackingFields,
  type TareItemSnapshot,
} from "@kataria-syntex/shared/packing-challan";
import {
  packingTotals,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import { packingGoodNetKgSql, readPackingGoodSummary } from "./packing-totals";

/**
 * SQLite stands in for TiDB with small MySQL-compatible JSON functions. The
 * generated query is run as-is, so the SQL formula is compared directly with
 * the shared packingTotals calculation.
 */
function parsePath(doc: unknown, path: string): unknown {
  const match = /^\$\.(\w+)(?:\[(\d+)\]\.(\w+))?$/.exec(path);
  if (!match || typeof doc !== "object" || doc === null) return undefined;
  const [, key, index, field] = match;
  const top = (doc as Record<string, unknown>)[key ?? ""];
  if (index === undefined) return top;
  if (!Array.isArray(top)) return undefined;
  const row = top[Number(index)];
  if (typeof row !== "object" || row === null) return undefined;
  return (row as Record<string, unknown>)[field ?? ""];
}

function parseJson(text: unknown): unknown {
  if (typeof text !== "string") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function mysqlJsonExtract(doc: unknown, path: unknown): string | number | null {
  const value = parsePath(parseJson(doc), String(path ?? ""));
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "string") return value;
  return String(value);
}

function mysqlJsonType(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return "DOUBLE";
  if (typeof value === "string") {
    if (value.startsWith("[") || value.startsWith("{")) {
      const parsed = parseJson(value);
      if (Array.isArray(parsed)) return "ARRAY";
      if (parsed && typeof parsed === "object") return "OBJECT";
    }
    return "STRING";
  }
  return "STRING";
}

type SqliteFunctions = {
  function(name: string, fn: (...args: unknown[]) => unknown): void;
};

function sqliteDb() {
  const db = new Database(":memory:");
  const register = (name: string, fn: (...args: unknown[]) => unknown) =>
    (db as unknown as SqliteFunctions).function(name, fn);
  register("json_extract", mysqlJsonExtract);
  register("json_unquote", (value: unknown) => value);
  register("json_valid", (doc: unknown) =>
    parseJson(doc) === undefined ? 0 : 1,
  );
  register("json_type", mysqlJsonType);
  register("json_length", (doc: unknown, path: unknown) => {
    const value = parsePath(parseJson(doc), String(path ?? ""));
    return Array.isArray(value) ? value.length : null;
  });
  register("concat", (...args: unknown[]) =>
    args.some((value) => value === null || value === undefined)
      ? null
      : args.map((value) => String(value)).join(""),
  );
  db.exec("create table `operation_records` (`id` text, `data` text)");
  return db;
}

const tareItems = [
  {
    id: "tube-1",
    label: "Paper tube",
    weightKg: 0.025,
    appliesTo: "cone" as const,
  },
  {
    id: "tube-2",
    label: "PVC tube",
    weightKg: 0.042,
    appliesTo: "cone" as const,
  },
  {
    id: "carton-1",
    label: "Carton",
    weightKg: 1.86,
    appliesTo: "row" as const,
  },
] satisfies TareItemSnapshot[];

const mixedRecord = packingRecordSchema.parse({
  companyId: "company",
  date: "2026-11-26",
  lotNo: "MIXED-LOT",
  colorId: null,
  colorLabel: "",
  denier: "150D/48",
  tareItems,
  remarks: "",
  boxes: [
    {
      key: "formula",
      boxNo: "BOX-1",
      cones: "10",
      grossKg: "15",
      baseTareKg: "0.05",
      lessKg: null,
      isReject: false,
      rejectNote: "",
      batchId: "batch-1",
    },
    {
      key: "zero-cones",
      boxNo: "BOX-2",
      cones: "0",
      grossKg: "5",
      baseTareKg: "",
      lessKg: null,
      isReject: false,
      rejectNote: "",
      batchId: "batch-2",
    },
    {
      key: "zero-override",
      boxNo: "BOX-3",
      cones: "4",
      grossKg: "6",
      baseTareKg: "1",
      lessKg: "0",
      isReject: false,
      rejectNote: "",
      batchId: "batch-3",
    },
    {
      key: "blank-override",
      boxNo: "BOX-4",
      cones: "3",
      grossKg: "4",
      baseTareKg: "0.5",
      lessKg: "",
      isReject: false,
      rejectNote: "",
      batchId: "batch-4",
    },
    {
      key: "reject",
      boxNo: "BOX-5",
      cones: "2",
      grossKg: "3",
      baseTareKg: "0.2",
      lessKg: "0.7",
      isReject: true,
      rejectNote: "Off shade",
      batchId: "batch-5",
    },
  ],
  id: "pack-1",
  revision: 1,
  updatedAt: "2026-11-26T09:00:00.000Z",
  totalBoxes: 0,
  rejectBoxes: 0,
  totalCones: 0,
  totalGrossKg: 0,
  totalLessKg: 0,
  totalNetKg: 0,
});

const rawTareItems = [
  { id: "tube", label: "Paper tube", weightKg: 0.1, appliesTo: "cone" },
  { id: "carton", label: "Carton", weightKg: 0.3, appliesTo: "row" },
] satisfies TareItemSnapshot[];

const blankConeBoxes = [
  {
    key: "blank-cones",
    boxNo: "BOX-6",
    cones: "",
    grossKg: "8",
    baseTareKg: "",
    lessKg: null,
    isReject: false,
    rejectNote: "",
  },
  {
    key: "zero-cones",
    boxNo: "BOX-7",
    cones: "0",
    grossKg: "2",
    baseTareKg: "0.2",
    lessKg: null,
    isReject: false,
    rejectNote: "",
  },
  {
    key: "direct",
    boxNo: "BOX-8",
    cones: "5",
    grossKg: "10",
    baseTareKg: "",
    lessKg: "2.5",
    isReject: false,
    rejectNote: "",
  },
  {
    key: "reject",
    boxNo: "BOX-9",
    cones: "1",
    grossKg: "2",
    baseTareKg: "",
    lessKg: null,
    isReject: true,
    rejectNote: "Damaged",
  },
] as unknown as PackingFields["boxes"];

const blankConeRecord = {
  id: "pack-2",
  tareItems: rawTareItems,
  boxes: blankConeBoxes,
};

function inlineParams(query: { sql: string; params: unknown[] }) {
  let index = 0;
  return query.sql.replace(/\?/g, () => String(query.params[index++] ?? ""));
}

describe("packing totals SQL", () => {
  test("matches packingTotals for mixed cone and row items, overrides, blank cones and rejects", async () => {
    const db = sqliteDb();
    const insert = db.prepare(
      "insert into `operation_records` (`id`, `data`) values (?, ?)",
    );
    insert.run(mixedRecord.id, JSON.stringify(mixedRecord));
    insert.run(
      blankConeRecord.id,
      JSON.stringify({
        ...mixedRecord,
        ...blankConeRecord,
      }),
    );

    const expectedPerRecord = [
      {
        id: mixedRecord.id,
        totals: packingTotals(mixedRecord.boxes, mixedRecord.tareItems),
      },
      {
        id: blankConeRecord.id,
        totals: packingTotals(blankConeBoxes, rawTareItems),
      },
    ];

    const scalar = new MySqlDialect().sqlToQuery(packingGoodNetKgSql());
    const scalarRows = db
      .query(
        `SELECT \`id\`, ${inlineParams(scalar)} AS net FROM \`operation_records\` ORDER BY \`id\``,
      )
      .all() as Array<{ id: string; net: number }>;
    expect(
      scalarRows
        .map((row) => ({ id: row.id, net: row.net }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual(
      expectedPerRecord
        .map((row) => ({ id: row.id, net: row.totals.totalNetKg }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    );

    let captured = "";
    const client = connect({
      host: "database.example.invalid",
      username: "test",
      password: "test",
      database: "test",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query?: string;
        };
        captured = body.query ?? "";
        return Response.json(
          { rows: [], types: [], rowsAffected: 0 },
          { headers: { "TiDB-Session": "packing-totals-test" } },
        );
      },
    });
    await readPackingGoodSummary(drizzle({ client }), sql`1 = 1`);
    expect(captured).not.toContain("?");
    const summary = db.query(captured).get() as Record<string, number> | null;
    expect(summary).not.toBeNull();

    const expected = expectedPerRecord.reduce(
      (total, row) => ({
        record_count: total.record_count + 1,
        total_boxes: total.total_boxes + row.totals.totalBoxes,
        total_gross_kg: roundKg3(
          total.total_gross_kg + row.totals.totalGrossKg,
        ),
        total_less_kg: roundKg3(total.total_less_kg + row.totals.totalLessKg),
        total_net_kg: roundKg3(total.total_net_kg + row.totals.totalNetKg),
        total_cones: total.total_cones + row.totals.totalCones,
        reject_boxes: total.reject_boxes + row.totals.rejectBoxes,
        reject_net_kg: roundKg3(total.reject_net_kg + row.totals.rejectNetKg),
      }),
      {
        record_count: 0,
        total_boxes: 0,
        total_gross_kg: 0,
        total_less_kg: 0,
        total_net_kg: 0,
        total_cones: 0,
        reject_boxes: 0,
        reject_net_kg: 0,
      },
    );
    expect(summary).toEqual(expected);
    expect(summary).toMatchObject({
      record_count: 2,
      total_boxes: 7,
      total_gross_kg: 50,
      total_less_kg: 7.74,
      total_net_kg: 42.26,
      total_cones: 22,
      reject_boxes: 2,
      reject_net_kg: 3.9,
    });
  });

  test("reads the unified tare fields and no removed gram fields", async () => {
    const scalar = new MySqlDialect().sqlToQuery(packingGoodNetKgSql());
    expect(scalar.sql).toContain("$.tareItems[");
    expect(scalar.sql).toContain("weightKg");
    expect(scalar.sql).toContain("appliesTo");
    expect(scalar.sql).toContain("baseTareKg");
    expect(scalar.sql).toContain("lessKg");
    expect(scalar.sql).toContain("JSON_TYPE");
    expect(scalar.sql).toContain("isReject");
    expect(scalar.sql).not.toContain(".unit");

    let captured = "";
    const client = connect({
      host: "database.example.invalid",
      username: "test",
      password: "test",
      database: "test",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query?: string;
        };
        captured = body.query ?? "";
        return Response.json(
          { rows: [], types: [], rowsAffected: 0 },
          { headers: { "TiDB-Session": "packing-totals-test" } },
        );
      },
    });
    await readPackingGoodSummary(drizzle({ client }), sql`1 = 1`);
    expect(captured).toContain("$.tareItems[");
    expect(captured).toContain("weightKg");
    expect(captured).toContain("appliesTo");
    expect(captured).toContain("baseTareKg");
    expect(captured).toContain("lessKg");
    expect(captured).toContain("isReject");
  });
});
