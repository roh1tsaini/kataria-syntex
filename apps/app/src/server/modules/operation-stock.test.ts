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
import { RegisterError } from "./operation-register-rules";
import { applyOperationStock, operationStock } from "./operation-stock";

type Row = Record<string, string | number | null>;

const company = "company";
const at = "2026-11-26T09:00:00.000Z";

/**
 * Names the selected columns the way the driver reports them. A subquery in the
 * select list carries its own `from` and commas, so the list ends at the first
 * `from` outside any parentheses.
 */
function selectedFields(query: string): string[] {
  const start = /^select /i.exec(query)?.[0].length ?? 0;
  const fields: string[] = [];
  let depth = 0;
  let field = "";
  for (let index = start; index < query.length; index++) {
    const character = query[index] ?? "";
    if (depth === 0 && query.slice(index, index + 6).toLowerCase() === " from ")
      break;
    if (character === "(") depth++;
    if (character === ")") depth--;
    if (depth === 0 && character === ",") {
      fields.push(field.trim());
      field = "";
      continue;
    }
    field += character;
  }
  fields.push(field.trim());
  return fields.map(
    (text) =>
      / as `([^`]+)`$/i.exec(text)?.[1] ??
      [...text.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ??
      text,
  );
}

/**
 * One joined table cannot be reproduced by a fixture, so the reflected tables
 * alone answer their own predicates: the driver inlines every bound value, and
 * a row that fails a stated equality or `in` list never reaches the module.
 */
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
      const body: unknown = JSON.parse(init?.body ?? "{}");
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
      const fields = selectedFields(query);
      const selected = (tables[table ?? ""] ?? []).filter(
        (row) => !reflect.includes(table ?? "") || reflected(row, query),
      );
      return Response.json(
        {
          rows: selected.map((row) =>
            fields.map((field) =>
              row[field] == null ? null : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type:
              typeof selected[0]?.[name] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "operation-stock-test-session" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

const stock = (overrides: Row = {}): Row => ({
  id: "ret-1",
  company_id: company,
  owner_id: company,
  owner_type: "company",
  holder_id: company,
  holder_type: "factory",
  stage: "returned",
  lot_no: "LOT-1",
  color_id: null,
  denier: "150D/48",
  kg: 100,
  allocated_kg: 10,
  cones: 10,
  weight_supplied: 1,
  quantity_review_required: 0,
  all_material_moved: 0,
  stock_revision: 2,
  created_at: at,
  updated_at: at,
  deleted_at: null,
  ...overrides,
});

const box = (): Row =>
  stock({ id: "box-1", stage: "packed", kg: 10, allocated_kg: 0 });

const output = (overrides: Row = {}): Row => ({
  batch_id: "ret-1",
  qc_status: "good",
  matching_status: "matched",
  ...overrides,
});

function packing(totalNetKg: number): PackingRecord {
  const fields = packingSaveSchema.parse({
    revision: null,
    reason: "",
    fields: {
      companyId: company,
      sourceBatchId: "ret-1",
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

/** A saved record always reaches this module inside its own transaction. */
const guard = (data: { db: ReturnType<typeof drizzle> }) =>
  data.db.transaction((tx) =>
    applyOperationStock(tx, packing(10), packing(10), at),
  );

/**
 * A saved delivery challan whose only portion of `ret-1` weighs nothing. That
 * is what leaves a record holding a zero-kilogram allocation on a batch that
 * can later be retired and soft-deleted underneath it.
 */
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
    consigneePartyId: null,
    consigneeName: "",
    consigneeAddress: "",
    throughPartyId: null,
    through: "",
    ppRrMrNo: "",
    lrNo: "",
    vehicleNo: "",
    driver: "",
    ewayBillNo: "",
    brokerId: null,
    broker: "",
    buyersOrderNo: "",
    invoiceNo: "",
    hsnCode: "",
    remarks: "",
    rows: [
      {
        key: "row-1",
        sourceBatchId: "ret-1",
        boxNo: "",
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
  test("the chooser offers returned yarn only when its portion is matched and passes QC", async () => {
    const data = database({ batches: [stock(), box()] });
    await operationStock(data.db, company, false);
    const [query = ""] = data.queries;
    expect(query).toMatch(
      /`worker_return_outputs`.`matching_status` = 'matched'/,
    );
    expect(query).toMatch(
      /`worker_return_outputs`.`qc_status` in \('good', 'unchecked'\)/,
    );
    expect(query).toMatch(/`batches`.`deleted_at` is null/);
  });
  test("a saved record keeps no returned batch whose quality check failed, even without a change in quantity", async () => {
    const data = database(
      {
        batches: [stock(), box()],
        worker_return_outputs: [output({ qc_status: "failed" })],
      },
      ["worker_return_outputs"],
    );
    const attempt = guard(data);
    await expect(attempt).rejects.toBeInstanceOf(RegisterError);
    await expect(attempt).rejects.toMatchObject({
      code: "operation_stock_unavailable",
      status: 409,
    });
    expect(
      data.queries.some((query) => query.startsWith("update `batches`")),
    ).toBe(false);
  });
  test("a saved record keeps no returned batch whose portion is not matched yet, even without a change in quantity", async () => {
    const data = database(
      {
        batches: [stock(), box()],
        worker_return_outputs: [output({ matching_status: "needs_matching" })],
      },
      ["worker_return_outputs"],
    );
    await expect(guard(data)).rejects.toMatchObject({
      code: "operation_stock_unavailable",
    });
    const read = data.queries.find((query) =>
      query.includes("from `worker_return_outputs`"),
    );
    expect(read).toMatch(/`matching_status` = 'matched'/);
  });
  test("a smaller quantity on the same packing still checks the returned batch", async () => {
    const data = database(
      {
        batches: [stock(), box()],
        worker_return_outputs: [output({ qc_status: "failed" })],
      },
      ["worker_return_outputs"],
    );
    await expect(
      data.db.transaction((tx) =>
        applyOperationStock(tx, packing(10), packing(5), at),
      ),
    ).rejects.toMatchObject({ code: "operation_stock_unavailable" });
  });
  test("a matched returned batch that passed QC still packs when the quantity stays the same", async () => {
    const data = database(
      {
        batches: [stock(), box()],
        worker_return_outputs: [output()],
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
      ["worker_return_outputs"],
    );
    await expect(guard(data)).resolves.toBeUndefined();
    expect(
      data.queries.filter((query) =>
        query.startsWith("insert into `packing_box_links`"),
      ),
    ).toHaveLength(1);
  });
  test("binning a zero-kilogram portion frees it on a batch retired after the save", async () => {
    const data = database({
      batches: [stock({ allocated_kg: 0, deleted_at: at })],
      operation_batch_allocations: [
        { record_id: "challan-1", batch_id: "ret-1" },
      ],
    });
    await expect(
      data.db.transaction((tx) =>
        applyOperationStock(tx, zeroKgDelivery(), null, at),
      ),
    ).resolves.toBeUndefined();
    // The portion held nothing, so the retired batch keeps its zero allocation.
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
