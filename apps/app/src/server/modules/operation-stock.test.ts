import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  challanRecordSchema,
  packingRecordSchema,
  packingSaveSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ChallanRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import { applyOperationStock, operationStock } from "./operation-stock";

type Row = Record<string, string | number | null>;

const company = "company";
const at = "2026-11-26T09:00:00.000Z";

function selectedColumns(
  query: string,
): { alias: string; expression: string }[] {
  const start = /^select /i.exec(query)?.[0].length ?? 0;
  const columns: { alias: string; expression: string }[] = [];
  let depth = 0;
  let field = "";
  const push = () => {
    const expression = field.trim();
    field = "";
    columns.push({
      expression,
      alias:
        / as `([^`]+)`$/i.exec(expression)?.[1] ??
        [...expression.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ??
        expression,
    });
  };
  for (let index = start; index < query.length; index++) {
    const character = query[index] ?? "";
    if (depth === 0 && query.slice(index, index + 6).toLowerCase() === " from ")
      break;
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (depth === 0 && character === ",") {
      push();
      continue;
    }
    field += character;
  }
  push();
  return columns;
}

/**
 * The value the guarded SQL extraction returns for one stored record JSON: a
 * real JSON string passes through, and JSON null, true, false, numbers,
 * objects, arrays, a missing key and malformed JSON all read as null, the
 * same semantics the CASE expression states in the query.
 */
function guardedJsonString(data: string, key: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const value = (parsed as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}

function reflected(row: Row, query: string): boolean {
  for (const [, column, values] of query.matchAll(
    /`([^`]+)` in \(([^)]*)\)/g,
  )) {
    if (!column || !values) continue;
    const listed = [...values.matchAll(/'((?:[^']|'')*)'/g)].map(([, value]) =>
      (value ?? "").replace(/''/g, "'"),
    );
    if (listed.length && !listed.includes(String(row[column]))) return false;
  }
  for (const [, column, value] of query.matchAll(
    /`([^`]+)` = '((?:[^']|'')*)'/g,
  ))
    if (row[column ?? ""] !== (value ?? "").replace(/''/g, "'")) return false;
  return true;
}

function database(
  tables: Record<string, Row[]>,
  reflect: readonly string[] = [],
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
        throw new Error("bad_request");
      const query = body.query;
      queries.push(query);
      const table = /\bfrom `([^`]+)`/i.exec(query)?.[1];
      const columns = selectedColumns(query);
      const selected = (tables[table ?? ""] ?? []).filter(
        (row) => !reflect.includes(table ?? "") || reflected(row, query),
      );
      return Response.json(
        {
          rows: selected.map((row) =>
            columns.map(({ alias, expression }) => {
              // A guarded JSON extraction reads the joined record JSON the
              // way the CASE expression in the query states it.
              const key = /json_extract\([^,]+,\s*'\$\.([A-Za-z]+)'\)/.exec(
                expression,
              )?.[1];
              if (key && typeof row.data === "string") {
                return guardedJsonString(row.data, key);
              }
              const value = row[alias];
              return value == null ? null : String(value);
            }),
          ),
          types: columns.map(({ alias }) => ({
            name: alias,
            type:
              typeof selected[0]?.[alias] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "operation-stock-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const box = (overrides: Row = {}): Row => ({
  id: "box-1",
  company_id: company,
  owner_id: company,
  owner_type: "company",
  holder_id: company,
  holder_type: "factory",
  stage: "packed",
  lot_no: "LOT-1",
  color_id: null,
  denier: "150D/48",
  kg: 10,
  allocated_kg: 0,
  cones: 10,
  quantity_review_required: 0,
  all_material_moved: 0,
  stock_revision: 1,
  created_at: at,
  updated_at: at,
  deleted_at: null,
  ...overrides,
});

function packing(totalNetKg: number): PackingRecord {
  const fields = packingSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: company,
      date: "2026-11-26",
      lotNo: "LOT-1",
      colorId: null,
      colorLabel: "",
      denier: "150D/48",
      tubeTareId: null,
      tubeTareLabel: "None (0 g)",
      tubeGrams: 0,
      boxTareId: null,
      boxTareLabel: "None (0 g)",
      boxGrams: 0,
      remarks: "",
      boxes: [
        {
          key: "box-1",
          boxNo: "BOX-1",
          unit: "kg" as const,
          gross: String(totalNetKg),
          cones: "10",
          manualLess: false,
          less: "",
          isReject: false,
          rejectNote: "",
        },
      ],
    },
  }).fields;
  return packingRecordSchema.parse({
    ...fields,
    id: "pack-1",
    updatedAt: at,
    revision: 1,
    totalBoxes: 1,
    rejectBoxes: 0,
    totalCones: 10,
    totalGrossKg: totalNetKg,
    totalLessKg: 0,
    totalNetKg,
    boxes: fields.boxes.map((row) => ({ ...row, batchId: "box-1" })),
  });
}

function zeroKgDelivery(): ChallanRecord {
  return challanRecordSchema.parse({
    id: "challan-1",
    companyId: company,
    challanType: "delivery",
    seriesCode: "DC1",
    customHeading: "",
    date: "2026-11-26",
    partyId: "party-1",
    partyName: "Mehta Textiles",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    rows: [
      {
        key: "row-1",
        sourceBatchId: "box-1",
        boxNo: "BOX-1",
        lotNo: "LOT-1",
        denier: "150D/48",
        colorId: null,
        colorLabel: "",
        bags: "",
        cones: "10",
        grossKg: "0",
        lessKg: "0",
      },
    ],
    challanNo: "DC1-1",
    financialYear: "FY 2026-27",
    reason: "",
    totalRows: 1,
    totalBags: 0,
    totalCones: 10,
    totalGrossKg: 0,
    totalLessKg: 0,
    totalNetKg: 0,
    revision: 1,
    updatedAt: at,
  });
}

describe("operation stock", () => {
  test("packing stock returns empty without querying raw or worker tables", async () => {
    const data = database({ batches: [box()] });
    expect(await operationStock(data.db, company, true)).toEqual([]);
    expect(data.queries).toEqual([]);
  });

  test("challan stock chooser offers only available active packed boxes owned by the company", async () => {
    const data = database({ batches: [box()] });
    await operationStock(data.db, company, false);
    const [query = ""] = data.queries;
    expect(query).toMatch(/`batches`.`stage` = 'packed'/);
    expect(query).toMatch(/`batches`.`owner_type` = 'company'/);
    expect(query).toMatch(/`batches`.`deleted_at` is null/);
  });

  test("source link fields pass only JSON strings and read every other JSON value as null", async () => {
    const data = database({
      batches: [
        box({
          id: "box-1",
          data: JSON.stringify({
            orderId: "order-1",
            orderNo: "42",
            customerId: "party-1",
          }),
        }),
        box({
          id: "box-2",
          data: JSON.stringify({
            orderId: null,
            orderNo: true,
            customerId: 42,
          }),
        }),
        box({
          id: "box-3",
          data: JSON.stringify({
            orderId: 42,
            orderNo: { nested: true },
            customerId: ["party-1"],
          }),
        }),
        box({ id: "box-4", data: '{"orderId":"order-4"}' }),
        box({ id: "box-5", data: "not json {" }),
      ],
    });

    const choices = await operationStock(data.db, company, false);
    const byId = new Map(choices.map((choice) => [choice.id, choice]));

    // Real JSON strings pass through, including a numeric-looking string.
    expect(byId.get("box-1")).toMatchObject({
      orderId: "order-1",
      orderNo: "42",
      customerId: "party-1",
    });
    // JSON null, true and a number never unquote into "null", "true" or "42".
    expect(byId.get("box-2")).toMatchObject({
      orderId: null,
      orderNo: "",
      customerId: null,
    });
    // Numbers, objects and arrays read as null too.
    expect(byId.get("box-3")).toMatchObject({
      orderId: null,
      orderNo: "",
      customerId: null,
    });
    // A missing key reads as null while the present string still passes.
    expect(byId.get("box-4")).toMatchObject({
      orderId: "order-4",
      orderNo: "",
      customerId: null,
    });
    // Malformed JSON reads as null instead of raising a SQL error.
    expect(byId.get("box-5")).toMatchObject({
      orderId: null,
      orderNo: "",
      customerId: null,
    });

    // The emitted SQL carries the json_valid and json_type guards, so the
    // database itself answers NULL for every value above, and the
    // already-packed gate reads a JSON boolean only.
    const [query = ""] = data.queries;
    expect(query).toContain("json_valid(`operation_records`.`data`)");
    for (const field of ["orderId", "orderNo", "customerId"]) {
      expect(query).toContain(
        `json_type(json_extract(\`operation_records\`.\`data\`, '$.${field}')) = 'STRING'`,
      );
    }
    expect(query).toContain(
      "json_type(json_extract(`operation_records`.`data`, '$.alreadyPacked')) = 'BOOLEAN'",
    );
  });

  test("saving packing writes packed box links directly without querying source batches", async () => {
    const data = database(
      {
        batches: [box()],
        packing_box_links: [
          {
            batch_id: "box-1",
            packing_id: "pack-1",
            box_no: "BOX-1",
            gross_kg: 10,
            less_kg: 0,
            cones: 10,
          },
        ],
      },
      ["batches"],
    );
    await expect(
      data.db.transaction((tx) =>
        applyOperationStock(tx, packing(10), packing(10), at),
      ),
    ).resolves.toBeUndefined();
    expect(
      data.queries.filter((query) =>
        query.startsWith("insert into `packing_box_links`"),
      ),
    ).toHaveLength(1);
  });

  test("binning a zero-kilogram portion frees it on a batch retired after the save", async () => {
    const data = database({
      batches: [box({ allocated_kg: 0, deleted_at: at })],
      operation_batch_allocations: [
        { record_id: "challan-1", batch_id: "box-1" },
      ],
    });
    await expect(
      data.db.transaction((tx) =>
        applyOperationStock(tx, zeroKgDelivery(), null, at),
      ),
    ).resolves.toBeUndefined();
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(false);
    expect(
      data.queries.some((query) =>
        query.startsWith("delete from `operation_batch_allocations`"),
      ),
    ).toBe(true);
  });
});
