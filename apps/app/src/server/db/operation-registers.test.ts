import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { getColumns } from "drizzle-orm";
import {
  challanSaveSchema,
  packingRecordSchema,
  packingSaveSchema,
} from "@kataria-syntex/shared/packing-challan";
import { OperationError } from "../lib/stock-operation";
import {
  createColorRecipe,
  deleteColorRecipe,
  listColorRecipes,
  restoreColorRecipe,
  updateColorRecipe,
} from "../modules/color-recipes";
import {
  changeOperationDeletion,
  getOperationRecordDetail,
  nextOperationNumber,
  restoreOperationVersion,
  saveOperationRecord,
} from "../modules/operation-records";
import { lockedPackingBoxes } from "../modules/operation-stock";
import { fixtureAuth, writeAuthority } from "./auth-fixture";
import { operationRecords } from "./schema";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  fail?: boolean;
  inspect?: (query: string) => void;
};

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

function database(steps: Step[]) {
  let cursor = 0;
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
      ) {
        throw new Error("invalid_test_request");
      }
      queries.push(body.query);
      const step = steps[cursor++];
      if (!step) {
        throw new Error(`Unexpected query #${cursor}: ${body.query}`);
      }
      expect(body.query).toMatch(step.query);
      if (steps[0]?.query.test("BEGIN") && cursor > 1) {
        expect(init?.headers?.["TiDB-Session"]).toBe("ops-test-session");
      }
      step.inspect?.(body.query);
      const resultRows = step.rows ?? (step.row ? [step.row] : []);
      const fields = selectedFields(body.query);
      return Response.json(
        step.fail
          ? { code: "1105", message: "Simulated database error" }
          : {
              rows: resultRows.map((row) =>
                fields.map((field) =>
                  row[field] === undefined || row[field] === null
                    ? null
                    : String(row[field]),
                ),
              ),
              types: fields.map((name) => ({
                name,
                type:
                  typeof resultRows[0]?.[name] === "number"
                    ? "DOUBLE"
                    : "VARCHAR",
              })),
              rowsAffected: 1,
            },
        {
          status: step.fail ? 400 : 200,
          headers: { "TiDB-Session": "ops-test-session" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    queries,
    done: () => expect(cursor).toBe(steps.length),
  };
}

function historySteps(version = 0): Step[] {
  return [
    {
      query: /^select .* from `history_version_counters`.*for update$/,
      // The locked read answers the counter and the newest retained version.
      row: { last_version: version, legacy_max: version },
    },
    { query: /^update `history_version_counters` set `last_version`/ },
    { query: /^insert into `history`/ },
  ];
}

function stockOpPending(scope: string, requestId: string): Step[] {
  return [
    {
      query: /^select .* from `stock_operations`.*for update$/,
    },
    {
      query: /^insert into `stock_operations`/,
      inspect: (query) => {
        expect(query).toContain(requestId);
        expect(query).toContain(scope);
      },
    },
  ];
}

const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };

const auth = fixtureAuth("staff-1");
const companyId = "comp-1";
const sourceBatchRow: Row = {
  id: "batch-source-1",
  company_id: companyId,
  stage: "packed",
  owner_id: companyId,
  owner_type: "company",
  holder_id: companyId,
  holder_type: "factory",
  kg: 40,
  allocated_kg: 5,
  cones: 40,
  lot_no: "KS-104",
  color_id: null,
  denier: "150D/48",
  stock_revision: 2,
  quantity_review_required: 0,
  all_material_moved: 0,
  created_at: "2026-11-20T09:00:00.000Z",
  updated_at: "2026-11-20T09:00:00.000Z",
  deleted_at: null,
};

const packingInput = packingSaveSchema.parse({
  revision: null,
  reason: "",
  fields: {
    companyId,
    sourceBatchId: "batch-source-1",
    date: "2026-11-26",
    lotNo: "KS-104",
    colorId: null,
    colorLabel: "",
    denier: "150D/48",
    tubeTareId: null,
    tubeTareLabel: "None (0 g)",
    tubeGrams: 0,
    boxTareId: null,
    boxTareLabel: "None (0 g)",
    boxGrams: 0,
    remarks: "Morning shift",
    boxes: [
      {
        key: "box-1",
        boxNo: "",
        unit: "kg" as const,
        gross: "10",
        cones: "10",
        manualLess: false,
        less: "",
        isReject: false,
        rejectNote: "",
      },
      {
        key: "box-2",
        boxNo: "",
        unit: "kg" as const,
        gross: "5",
        cones: "5",
        manualLess: false,
        less: "",
        isReject: false,
        rejectNote: "",
      },
    ],
  },
});

const opRef = {
  id: "11111111-1111-4111-8111-111111111111",
  createdAt: new Date().toISOString(),
};

describe("TiDB operation register transactions", () => {
  test("operation_records requires a company_id", () => {
    const companyId = Object.values(getColumns(operationRecords)).find(
      (column) => column.name === "company_id",
    );
    expect(companyId?.notNull).toBe(true);
  });

  test("the first annual preview skips issued numbers even if the challan was deleted", async () => {
    const issued = {
      id: "deleted-1",
      companyId,
      challanType: "custom",
      seriesCode: "SMP",
      customHeading: "Gate pass",
      challanNo: "SMP-7",
      date: "2027-04-01",
      financialYear: "FY 2026-27",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      reason: "",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "KS-104",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "",
          grossKg: "10",
          lessKg: "",
        },
      ],
      revision: 2,
      updatedAt: "2027-04-01T10:00:00.000Z",
      totalRows: 0,
      totalBags: 0,
      totalCones: 0,
      totalGrossKg: 0,
      totalLessKg: 0,
      totalNetKg: 0,
    };
    const fixture = database([
      {
        query: /^select .* from `operation_series_settings`/,
        row: { reset_on_financial_year: 1 },
      },
      { query: /^select .* from `operation_sequences`/ },
      {
        query: /^select .* from `operation_records`/,
        row: { data: JSON.stringify(issued) },
        inspect: (query) => {
          expect(query).toContain("'FY 2026-27'");
          expect(query).not.toContain("`deleted_at` is null");
        },
      },
    ]);
    await expect(
      nextOperationNumber(fixture.db, companyId, "SMP", "2026-11-26"),
    ).resolves.toBe("SMP-8");
    fixture.done();
  });

  test("a corrupt legacy challan row never blocks the next number", async () => {
    const issued = {
      id: "legacy-1",
      companyId,
      challanType: "custom",
      seriesCode: "SMP",
      customHeading: "Gate pass",
      challanNo: "SMP-4",
      date: "2026-11-20",
      financialYear: "FY 2026-27",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      reason: "",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "",
          lotNo: "KS-104",
          denier: "150D/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "",
          grossKg: "10",
          lessKg: "",
        },
      ],
      revision: 1,
      updatedAt: "2026-11-20T10:00:00.000Z",
      totalRows: 0,
      totalBags: 0,
      totalCones: 0,
      totalGrossKg: 0,
      totalLessKg: 0,
      totalNetKg: 0,
    };
    const fixture = database([
      {
        query: /^select .* from `operation_series_settings`/,
        row: { reset_on_financial_year: 0 },
      },
      { query: /^select .* from `operation_sequences`/ },
      {
        query: /^select .* from `operation_records`/,
        rows: [
          { data: "{broken" },
          { data: JSON.stringify({ seriesCode: "SMP", challanNo: "SMP-3" }) },
          { data: JSON.stringify(issued) },
        ],
      },
    ]);
    await expect(
      nextOperationNumber(fixture.db, companyId, "SMP", "2026-11-26"),
    ).resolves.toBe("SMP-5");
    fixture.done();
  });

  test("packing create atomically allocates sequence, creates packed boxes, and writes history", async () => {
    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      // The BOX counter read misses, so the reseed scans linked box numbers.
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
      },
      {
        query:
          /^select `packing_box_links`\.`box_no` from `packing_box_links` inner join `operation_records`.*`operation_records`\.`company_id` = 'comp-1'.*for update$/,
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 1 },
      },
      { query: /^update `operation_sequences`/ },
      {
        query: /^select .* from `batches`.*for update$/,
        row: sourceBatchRow,
      },
      { query: /^insert into `batches`/ },
      // Box numbers are checked globally against every live record.
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      { query: /^insert into `packing_box_links`/ },
      { query: /^insert into `operation_records`/ },
      ...historySteps(0),
      { query: /^update `stock_operations`/ },
      commit,
    ]);

    const result = await saveOperationRecord(
      db,
      auth,
      { kind: "packing", input: packingInput },
      null,
      opRef,
    );
    expect(typeof result.id).toBe("string");
    expect(result.id.length).toBeGreaterThan(10);
    done();
  });

  test("a missing BOX counter reseeds from the highest linked box number", async () => {
    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      // No counter row, so the reseed scans the linked box numbers.
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
      },
      {
        query:
          /^select `packing_box_links`\.`box_no` from `packing_box_links` inner join `operation_records`.*`operation_records`\.`company_id` = 'comp-1'.*for update$/,
        rows: [{ box_no: "BOX-7" }, { box_no: "BOX-3" }, { box_no: "ABC-9" }],
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 8 },
      },
      { query: /^update `operation_sequences`/ },
      {
        query: /^select .* from `batches`.*for update$/,
        row: sourceBatchRow,
      },
      { query: /^insert into `batches`/ },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      {
        query: /^insert into `packing_box_links`/,
        inspect: (q) => {
          expect(q).toContain("BOX-8");
          expect(q).toContain("BOX-9");
        },
      },
      {
        query: /^insert into `operation_records`/,
        inspect: (q) => expect(q).toContain("BOX-8"),
      },
      ...historySteps(0),
      { query: /^update `stock_operations`/ },
      commit,
    ]);

    const result = await saveOperationRecord(
      db,
      auth,
      { kind: "packing", input: packingInput },
      null,
      opRef,
    );
    expect(typeof result.id).toBe("string");
    done();
  });

  test("a box number held by another live record conflicts on a packing save", async () => {
    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
      },
      {
        query:
          /^select `packing_box_links`\.`box_no` from `packing_box_links` inner join `operation_records`.*`operation_records`\.`company_id` = 'comp-1'.*for update$/,
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 1 },
      },
      { query: /^update `operation_sequences`/ },
      {
        query: /^select .* from `batches`.*for update$/,
        row: sourceBatchRow,
      },
      { query: /^insert into `batches`/ },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
        row: { id: "pack-9" },
      },
      rollback,
    ]);

    await expect(
      saveOperationRecord(
        db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).rejects.toMatchObject({ code: "operation_conflict", status: 409 });
    done();
  });

  test("packing create rolls back cleanly if writing history fails", async () => {
    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
      },
      {
        query:
          /^select `packing_box_links`\.`box_no` from `packing_box_links` inner join `operation_records`.*`operation_records`\.`company_id` = 'comp-1'.*for update$/,
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 1 },
      },
      { query: /^update `operation_sequences`/ },
      { query: /^select .* from `batches`.*for update$/, row: sourceBatchRow },
      { query: /^insert into `batches`/ },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      { query: /^insert into `packing_box_links`/ },
      { query: /^insert into `operation_records`/ },
      {
        query: /^select .* from `history_version_counters`.*for update$/,
        row: { last_version: 0, legacy_max: 0 },
      },
      { query: /^update `history_version_counters` set `last_version`/ },
      { query: /^insert into `history`/, fail: true },
      rollback,
    ]);

    await expect(
      saveOperationRecord(
        db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).rejects.toThrow();
    done();
  });

  test("lockedPackingBoxes and getOperationRecordDetail expose box ids used in delivery challans", async () => {
    const packedRecord = packingRecordSchema.parse({
      ...packingInput.fields,
      id: "pack-1",
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      totalBoxes: 2,
      rejectBoxes: 0,
      totalCones: 15,
      totalGrossKg: 15,
      totalLessKg: 0,
      totalNetKg: 15,
      boxes: [
        { ...packingInput.fields.boxes[0]!, boxNo: "BOX-1", batchId: "pbox-1" },
        { ...packingInput.fields.boxes[1]!, boxNo: "BOX-2", batchId: "pbox-2" },
      ],
    });

    const { db, done } = database([
      {
        query: /^select .* from `operation_records`/,
        row: {
          id: "pack-1",
          kind: "packing",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(packedRecord),
          updated_at: "2026-11-26T10:00:00.000Z",
          deleted_at: null,
        },
      },
      { query: /^select `id` from `batches`/ },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
        row: { batch_id: "pbox-1" },
      },
      { query: /^select `id` from `batches`/ },
      {
        query:
          /from `operation_batch_allocations` inner join `operation_records`/,
        row: {
          batch_id: "pbox-1",
          record_id: "challan-9",
          kind: "challan",
          data: JSON.stringify({ challanNo: "DC-9" }),
        },
      },
    ]);

    const detail = await getOperationRecordDetail(
      db,
      "packing",
      companyId,
      "pack-1",
    );
    expect(detail.lockedBoxIds).toEqual(["pbox-1"]);
    const record = detail.record as typeof detail.record & {
      boxStatuses?: { status: string; refNo: string | null }[];
      availableBoxes?: number;
    };
    expect(record.boxStatuses?.map((box) => box.status)).toEqual([
      "on_challan",
      "available",
    ]);
    expect(record.boxStatuses?.[0]?.refNo).toBe("DC-9");
    expect(record.availableBoxes).toBe(1);
    expect(
      await lockedPackingBoxes(
        database([
          { query: /^select `id` from `batches`/ },
          { query: /^select `batch_id` from `operation_batch_allocations`/ },
        ]).db,
        packedRecord,
      ),
    ).toEqual([]);
    done();
  });

  test("deleting or altering a locked packed box fails with operation_stock_in_use while unused box updates succeed", async () => {
    const existingRecord = {
      ...packingInput.fields,
      id: "pack-1",
      updatedAt: "2026-11-26T10:00:00.000Z",
      revision: 1,
      totalBoxes: 2,
      rejectBoxes: 0,
      totalCones: 15,
      totalGrossKg: 15,
      totalLessKg: 0,
      totalNetKg: 15,
      boxes: [
        { ...packingInput.fields.boxes[0]!, boxNo: "BOX-1", batchId: "pbox-1" },
        { ...packingInput.fields.boxes[1]!, boxNo: "BOX-2", batchId: "pbox-2" },
      ],
    };
    const pbox1: Row = {
      ...sourceBatchRow,
      id: "pbox-1",
      stage: "packed",
      kg: 10,
      allocated_kg: 10,
      cones: 10,
      stock_revision: 2,
    };
    const pbox2: Row = {
      ...sourceBatchRow,
      id: "pbox-2",
      stage: "packed",
      kg: 5,
      allocated_kg: 0,
      cones: 5,
      stock_revision: 1,
    };

    const deleteDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: {
          id: "pack-1",
          kind: "packing",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(existingRecord),
          updated_at: "2026-11-26T10:00:00.000Z",
          deleted_at: null,
        },
      },
      {
        query: /^select .* from `batches`.*for update$/,
        rows: [pbox1, pbox2, { ...sourceBatchRow, allocated_kg: 20 }],
      },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
        row: { batch_id: "pbox-1" },
      },
      rollback,
    ]);
    await expect(
      changeOperationDeletion(deleteDb.db, auth, "packing", "pack-1", {
        revision: 1,
        company: companyId,
      }),
    ).rejects.toMatchObject({ code: "operation_stock_in_use", status: 409 });
    deleteDb.done();

    const partialEditInput = {
      revision: 1,
      reason: "",
      fields: {
        ...packingInput.fields,
        boxes: [
          packingInput.fields.boxes[0]!,
          { ...packingInput.fields.boxes[1]!, gross: "7", cones: "7" },
        ],
      },
    };
    const editDb = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("packing.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: {
          id: "pack-1",
          kind: "packing",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(existingRecord),
          updated_at: "2026-11-26T10:00:00.000Z",
          deleted_at: null,
        },
      },
      {
        query: /^select .* from `batches`.*for update$/,
        rows: [pbox1, pbox2, { ...sourceBatchRow, allocated_kg: 20 }],
      },
      {
        query: /^select `batch_id` from `operation_batch_allocations`/,
        row: { batch_id: "pbox-1" },
      },
      {
        query: /^update `batches`.*`kg`/,
        inspect: (q) => {
          expect(q).toContain("pbox-2");
          expect(q).not.toContain("pbox-1");
        },
      },
      {
        query:
          /^select .* from `packing_box_links` inner join `operation_records`/,
      },
      { query: /^delete from `packing_box_links`/ },
      { query: /^insert into `packing_box_links`/ },
      { query: /^update `operation_records`/ },
      ...historySteps(1),
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    await expect(
      saveOperationRecord(
        editDb.db,
        auth,
        { kind: "packing", input: partialEditInput },
        "pack-1",
        opRef,
      ),
    ).resolves.toEqual({ id: "pack-1" });
    editDb.done();
  });

  test("idempotent stock operation replays completed result and rejects mismatched payload", async () => {
    let capturedHash = "";
    const captureDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select .* from `stock_operations`.*for update$/ },
      {
        query: /^insert into `stock_operations`/,
        inspect: (q) => {
          const match = /'([a-f0-9]{64})'/.exec(q);
          if (match?.[1]) capturedHash = match[1];
        },
      },
      { query: /^select `id` from `companies`.*for update$/, fail: true },
      rollback,
    ]);
    await expect(
      saveOperationRecord(
        captureDb.db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).rejects.toThrow();
    expect(capturedHash).toMatch(/^[a-f0-9]{64}$/);
    const hash = capturedHash;
    const replayDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `stock_operations`.*for update$/,
        row: {
          user_id: auth.userId,
          id: opRef.id,
          created_at: opRef.createdAt,
          expires_at: "2026-11-27T10:00:00.000Z",
          scope: "packing.save",
          request_hash: hash,
          state: "committed",
          result_version: 1,
          result: JSON.stringify({ id: "saved-pack-99" }),
        },
      },
      commit,
    ]);
    await expect(
      saveOperationRecord(
        replayDb.db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).resolves.toEqual({ id: "saved-pack-99" });
    replayDb.done();

    const conflictDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `stock_operations`.*for update$/,
        row: {
          user_id: auth.userId,
          id: opRef.id,
          created_at: opRef.createdAt,
          expires_at: "2026-11-27T10:00:00.000Z",
          scope: "packing.save",
          request_hash: "different-hash",
          state: "committed",
          result_version: 1,
          result: JSON.stringify({ id: "saved-pack-99" }),
        },
      },
      rollback,
    ]);
    await expect(
      saveOperationRecord(
        conflictDb.db,
        auth,
        { kind: "packing", input: packingInput },
        null,
        opRef,
      ),
    ).rejects.toBeInstanceOf(OperationError);
    conflictDb.done();
  });

  test("delivery challan validates packed box weights, allocates stock, resolves location address", async () => {
    const challanInput = challanSaveSchema.parse({
      revision: null,
      reason: "",
      fields: {
        companyId,
        challanType: "delivery" as const,
        seriesCode: "DC1",
        customHeading: "",
        date: "2026-11-26",
        partyId: "party-1",
        partyName: "Client Forged",
        deliveryLocationId: "loc-1",
        deliveryLocationLabel: "",
        remarks: "",
        rows: [
          {
            key: "r-1",
            sourceBatchId: "pbox-1",
            boxNo: "BOX-1",
            lotNo: "KS-104",
            denier: "150D/48",
            colorId: null,
            colorLabel: "",
            bags: "1",
            cones: "10",
            grossKg: "10",
            lessKg: "0",
          },
        ],
      },
    });

    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("challan.save", opRef.id),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select `id`, `name` from `parties`.*for update$/,
        row: { id: "party-1", name: "Shree Textiles" },
      },
      {
        query: /^select `id`, `address` from `locations`/,
        row: { id: "loc-1", address: "Gate 2, Ring Road, Surat" },
      },
      { query: /^select .* from `operation_series_settings`.*for update$/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 4 },
      },
      { query: /^insert into `operation_sequences`/ },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        row: { next_number: 4 },
      },
      { query: /^update `operation_sequences`/ },
      {
        query: /^insert into `operation_sequences`.*greatest/i,
        inspect: (query) => expect(query).toContain("2026-27"),
      },
      {
        query: /^select .* from `batches`.*for update$/,
        row: {
          ...sourceBatchRow,
          id: "pbox-1",
          stage: "packed",
          kg: 10,
          allocated_kg: 0,
          cones: 10,
        },
      },
      {
        query: /^select .* from `packing_box_links`/,
        row: {
          batch_id: "pbox-1",
          box_no: "BOX-1",
          gross_kg: 10,
          less_kg: 0,
          cones: 10,
        },
      },
      { query: /^update `batches`.*`allocated_kg`/ },
      { query: /^insert into `operation_batch_allocations`/ },
      {
        query: /^insert into `operation_records`/,
        inspect: (q) => {
          expect(q).toContain("DC1-4");
          expect(q).toContain("Shree Textiles");
          expect(q).toContain("Gate 2, Ring Road, Surat");
        },
      },
      ...historySteps(0),
      { query: /^update `stock_operations`/ },
      commit,
    ]);

    const created = await saveOperationRecord(
      db,
      auth,
      { kind: "challan", input: challanInput },
      null,
      opRef,
    );
    expect(typeof created.id).toBe("string");
    done();
  });

  test("version restore revalidates challan references and restores snapshot", async () => {
    const liveChallan = {
      companyId,
      challanType: "custom" as const,
      seriesCode: "SMP",
      customHeading: "Sample Gate Pass",
      date: "2026-11-26",
      partyId: "party-1",
      partyName: "Shree Textiles",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      rows: [
        {
          key: "r-1",
          sourceBatchId: null,
          boxNo: "S-1",
          lotNo: "KS-1",
          denier: "150D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "10",
          grossKg: "10",
          lessKg: "0",
        },
      ],
      id: "ch-1",
      updatedAt: "2026-11-26T10:05:00.000Z",
      revision: 2,
      reason: "Corrected lorry",
      challanNo: "SMP-1",
      totalRows: 1,
      totalBags: 1,
      totalCones: 10,
      totalGrossKg: 10,
      totalLessKg: 0,
      totalNetKg: 10,
    };
    const version1 = {
      ...liveChallan,
      revision: 1,
      remarks: "Old gate note",
      reason: "",
    };

    const { db, done } = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select `id` from `companies`.*for update$/,
        row: { id: companyId },
      },
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: {
          id: "ch-1",
          kind: "challan",
          company_id: companyId,
          date: "2026-11-26",
          data: JSON.stringify(liveChallan),
          updated_at: "2026-11-26T10:05:00.000Z",
          deleted_at: null,
        },
      },
      {
        query: /^select .* from `history`/,
        row: {
          id: "h-1",
          entity: "challan",
          entity_id: "ch-1",
          version: 1,
          kind: "create",
          before_data: null,
          data: JSON.stringify(version1),
          at: "2026-11-26T10:00:00.000Z",
          by_user_id: auth.userId,
          by_name: "Owner",
        },
      },
      {
        query: /^select `id`, `name` from `parties`.*for update$/,
        row: { id: "party-1", name: "Shree Textiles" },
      },
      {
        query: /^update `operation_records`/,
        inspect: (q) => {
          expect(q).toContain("Old gate note");
          expect(q).toContain("Restored version 1");
        },
      },
      ...historySteps(2),
      commit,
    ]);

    await expect(
      restoreOperationVersion(db, auth, "challan", companyId, "ch-1", 1),
    ).resolves.toEqual({ id: "ch-1" });
    done();
  });

  test("color recipes join names, validate references and save denier and note", async () => {
    const listDb = database([
      {
        query: /^select .* from `color_recipes` inner join `colors`.*order by/,
        rows: [
          {
            id: "rec-2",
            denier: "150/48",
            color_id: "color-2",
            name: "Royal Blue",
            note: "Second trial",
            created_at: "2026-11-26T09:00:00.000Z",
            updated_at: "2026-11-26T09:00:00.000Z",
            deleted_at: null,
          },
          {
            id: "rec-1",
            denier: "75/36",
            color_id: "color-1",
            name: "Maroon",
            note: "",
            created_at: "2026-11-26T09:00:00.000Z",
            updated_at: "2026-11-26T09:00:00.000Z",
            deleted_at: null,
          },
        ],
      },
    ]);
    await expect(listColorRecipes(listDb.db)).resolves.toEqual([
      {
        id: "rec-2",
        denier: "150/48",
        colorId: "color-2",
        colorName: "Royal Blue",
        note: "Second trial",
        createdAt: "2026-11-26T09:00:00.000Z",
        updatedAt: "2026-11-26T09:00:00.000Z",
      },
      {
        id: "rec-1",
        denier: "75/36",
        colorId: "color-1",
        colorName: "Maroon",
        note: "",
        createdAt: "2026-11-26T09:00:00.000Z",
        updatedAt: "2026-11-26T09:00:00.000Z",
      },
    ]);
    expect(listDb.queries[0]).toContain("order by `color_recipes`.`denier`");
    listDb.done();

    const createDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      {
        query: /^select `id`, `name` from `colors`/,
        row: { id: "color-2", name: "Royal Blue" },
      },
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      {
        query: /^select `id`, `denier` from `color_recipes`/,
        inspect: (q) => {
          expect(q).toContain("`color_recipes`.`deleted_at` is null");
          expect(q).toContain("color-2");
        },
      },
      {
        query: /^insert into `color_recipes`/,
        inspect: (q) => {
          expect(q).toContain("300 lichi");
          expect(q).toContain("color-2");
          expect(q).toContain("First trial");
          expect(q).not.toContain("Royal Blue");
        },
      },
      commit,
    ]);
    const created = await createColorRecipe(createDb.db, auth, {
      denier: "300 lichi",
      colorId: "color-2",
      note: "First trial",
    });
    expect(created).toMatchObject({
      denier: "300 lichi",
      colorId: "color-2",
      colorName: "Royal Blue",
      note: "First trial",
    });
    expect(typeof created.id).toBe("string");
    createDb.done();

    const updateDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `color_recipes`.*for update$/,
        row: {
          id: "rec-1",
          denier: "150/48",
          color_id: "color-1",
          note: "",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: "2026-11-26T09:00:00.000Z",
          deleted_at: null,
        },
      },
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      {
        query: /^select `id`, `name` from `colors`/,
        row: { id: "color-2", name: "Royal Blue" },
      },
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      { query: /^select `id`, `denier` from `color_recipes`/ },
      {
        query: /^update `color_recipes`/,
        inspect: (q) => {
          expect(q).toContain("300 lichi");
          expect(q).toContain("color-2");
          expect(q).toContain("Updated trial");
        },
      },
      commit,
    ]);
    await expect(
      updateColorRecipe(updateDb.db, auth, "rec-1", {
        denier: "300 lichi",
        colorId: "color-2",
        note: "Updated trial",
      }),
    ).resolves.toMatchObject({
      id: "rec-1",
      denier: "300 lichi",
      colorId: "color-2",
      colorName: "Royal Blue",
      note: "Updated trial",
    });
    updateDb.done();

    const missingDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select .* from `color_recipes`.*for update$/ },
      rollback,
    ]);
    await expect(
      updateColorRecipe(missingDb.db, auth, "rec-9", {
        denier: "300 lichi",
        colorId: "color-2",
        note: "Updated trial",
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    missingDb.done();
  });

  test("color recipe writes reject an unknown denier or color before writing", async () => {
    const badDenierDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      rollback,
    ]);
    await expect(
      createColorRecipe(badDenierDb.db, auth, {
        denier: "Unknown denier",
        colorId: "color-2",
        note: "",
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    badDenierDb.done();

    const badColorDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      { query: /^select `id`, `name` from `colors`/ },
      rollback,
    ]);
    await expect(
      createColorRecipe(badColorDb.db, auth, {
        denier: "300 lichi",
        colorId: "color-missing",
        note: "",
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    badColorDb.done();
  });

  test("color recipe create and update reject duplicate denier and color pairs", async () => {
    const duplicateCreateDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      {
        query: /^select `id`, `name` from `colors`/,
        row: { id: "color-2", name: "Royal Blue" },
      },
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      {
        query: /^select `id`, `denier` from `color_recipes`/,
        rows: [{ id: "rec-2", denier: "300 lichi" }],
      },
      rollback,
    ]);
    await expect(
      createColorRecipe(duplicateCreateDb.db, auth, {
        denier: " 300 LICHI ",
        colorId: "color-2",
        note: "",
      }),
    ).rejects.toMatchObject({ code: "color_recipe_taken", status: 409 });
    duplicateCreateDb.done();

    const duplicateUpdateDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `color_recipes`.*for update$/,
        row: {
          id: "rec-1",
          denier: "150/48",
          color_id: "color-1",
          note: "",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: "2026-11-26T09:00:00.000Z",
          deleted_at: null,
        },
      },
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      {
        query: /^select `id`, `name` from `colors`/,
        row: { id: "color-2", name: "Royal Blue" },
      },
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      {
        query: /^select `id`, `denier` from `color_recipes`/,
        rows: [
          { id: "rec-1", denier: "300 lichi" },
          { id: "rec-2", denier: "300 LICHI" },
        ],
      },
      rollback,
    ]);
    await expect(
      updateColorRecipe(duplicateUpdateDb.db, auth, "rec-1", {
        denier: "300 lichi",
        colorId: "color-2",
        note: "",
      }),
    ).rejects.toMatchObject({ code: "color_recipe_taken", status: 409 });
    duplicateUpdateDb.done();
  });

  test("color recipe delete soft deletes an active row and refuses missing or binned rows", async () => {
    const deleteDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select `id` from `color_recipes`.*for update$/,
        row: { id: "rec-1" },
        inspect: (q) => {
          expect(q).toContain("`color_recipes`.`deleted_at` is null");
        },
      },
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      {
        query: /^update `color_recipes`/,
        inspect: (q) => {
          expect(q).toContain("`deleted_at`");
          expect(q).toContain("`updated_at`");
        },
      },
      commit,
    ]);
    await expect(
      deleteColorRecipe(deleteDb.db, auth, "rec-1"),
    ).resolves.toBeUndefined();
    deleteDb.done();

    const missingDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select `id` from `color_recipes`.*for update$/,
        inspect: (q) => {
          expect(q).toContain("`color_recipes`.`deleted_at` is null");
        },
      },
      rollback,
    ]);
    await expect(
      deleteColorRecipe(missingDb.db, auth, "rec-9"),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    missingDb.done();
  });

  test("color recipe restore validates masters, duplicates and the 30-day window", async () => {
    const recentDeletedAt = new Date(Date.now() - 86_400_000).toISOString();
    const binnedRow: Row = {
      id: "rec-1",
      denier: "300 lichi",
      color_id: "color-2",
      note: "Restored trial",
      created_at: "2026-11-26T09:00:00.000Z",
      updated_at: recentDeletedAt,
      deleted_at: recentDeletedAt,
    };
    const restoreDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `color_recipes`.*for update$/,
        row: binnedRow,
        inspect: (q) => {
          expect(q).toContain("`color_recipes`.`deleted_at` is not null");
        },
      },
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      {
        query: /^select `id`, `name` from `colors`/,
        row: { id: "color-2", name: "Royal Blue" },
      },
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      { query: /^select `id`, `denier` from `color_recipes`/ },
      {
        query: /^update `color_recipes`/,
        inspect: (q) => {
          expect(q).toContain("`deleted_at` = null");
        },
      },
      commit,
    ]);
    await expect(
      restoreColorRecipe(restoreDb.db, auth, "rec-1"),
    ).resolves.toMatchObject({
      id: "rec-1",
      denier: "300 lichi",
      colorId: "color-2",
      colorName: "Royal Blue",
      note: "Restored trial",
    });
    restoreDb.done();

    const missingDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `color_recipes`.*for update$/,
        inspect: (q) => {
          expect(q).toContain("`color_recipes`.`deleted_at` is not null");
        },
      },
      rollback,
    ]);
    await expect(
      restoreColorRecipe(missingDb.db, auth, "rec-9"),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    missingDb.done();

    const expiredDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `color_recipes`.*for update$/,
        row: {
          ...binnedRow,
          deleted_at: new Date(Date.now() - 31 * 86_400_000).toISOString(),
        },
      },
      rollback,
    ]);
    await expect(
      restoreColorRecipe(expiredDb.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    expiredDb.done();

    const duplicateDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select .* from `color_recipes`.*for update$/, row: binnedRow },
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      {
        query: /^select `id`, `name` from `colors`/,
        row: { id: "color-2", name: "Royal Blue" },
      },
      { query: /^insert into `app_settings`/ },
      { query: /^select `key` from `app_settings`.*for update$/ },
      {
        query: /^select `id`, `denier` from `color_recipes`/,
        rows: [{ id: "rec-2", denier: "300 LICHI" }],
      },
      rollback,
    ]);
    await expect(
      restoreColorRecipe(duplicateDb.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "color_recipe_taken", status: 409 });
    duplicateDb.done();

    const binnedQualityDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select .* from `color_recipes`.*for update$/, row: binnedRow },
      { query: /^select `name` from `qualities`/ },
      rollback,
    ]);
    await expect(
      restoreColorRecipe(binnedQualityDb.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    binnedQualityDb.done();

    const binnedColorDb = database([
      begin,
      ...writeAuthority(auth.userId),
      { query: /^select .* from `color_recipes`.*for update$/, row: binnedRow },
      { query: /^select `name` from `qualities`/, row: { name: "300 LICHI" } },
      { query: /^select `id`, `name` from `colors`/ },
      rollback,
    ]);
    await expect(
      restoreColorRecipe(binnedColorDb.db, auth, "rec-1"),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    binnedColorDb.done();
  });
});
