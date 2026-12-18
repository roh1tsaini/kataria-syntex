import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  challanSaveSchema,
  packingRecordSchema,
  packingSaveSchema,
} from "@kataria-syntex/shared/packing-challan";
import { OperationError } from "../lib/stock-operation";
import {
  deleteColorRecipe,
  restoreColorRecipe,
  saveColorRecipe,
} from "../modules/color-recipes";
import {
  changeOperationDeletion,
  getOperationRecordDetail,
  nextOperationNumber,
  restoreOperationVersion,
  saveOperationRecord,
} from "../modules/operation-records";
import { RegisterError } from "../modules/operation-register-rules";
import { lockedPackingBoxes } from "../modules/operation-stock";
import { fixtureAuth, writeAuthority } from "./auth-fixture";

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
      vehicleNo: "",
      driver: "",
      ewayBillNo: "",
      hsnCode: "",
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
      vehicleNo: "",
      driver: "",
      ewayBillNo: "",
      hsnCode: "",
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
        query: /^select `box_no` from `packing_box_links`.*for update$/,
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
        query: /^select `box_no` from `packing_box_links`.*for update$/,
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
        query: /^select `box_no` from `packing_box_links`.*for update$/,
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
        query: /^select `box_no` from `packing_box_links`.*for update$/,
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

  test("delivery challan validates packed box weights, allocates stock, resolves location and customer tag", async () => {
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
        vehicleNo: "GJ-05-AB-1234",
        driver: "Ramesh",
        ewayBillNo: "",
        hsnCode: "5402",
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
        query: /^select `id`, `name`, `address` from `parties`.*for update$/,
        row: { id: "party-1", name: "Shree Textiles", address: "" },
      },
      {
        query: /^select `id`, `name` from `locations`/,
        row: { id: "loc-1", name: "Surat Unit 2" },
      },
      {
        query: /^select .* from `parties`.*for update$/,
        row: { id: "party-1", tags: '["customer"]' },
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
          expect(q).toContain("Surat Unit 2");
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
      vehicleNo: "GJ-05-NEW",
      driver: "",
      ewayBillNo: "",
      hsnCode: "",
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
      vehicleNo: "GJ-05-OLD",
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
        query: /^select `id`, `name`, `address` from `parties`.*for update$/,
        row: { id: "party-1", name: "Shree Textiles", address: "" },
      },
      {
        query: /^update `operation_records`/,
        inspect: (q) => {
          expect(q).toContain("GJ-05-OLD");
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

  test("color recipe save, delete to recycle bin, and restore run atomically", async () => {
    const colorRow: Row = {
      id: "color-1",
      name: "Royal Blue",
      code: "RB-1",
      party_id: null,
      notes: "",
      recipes: JSON.stringify([
        {
          id: "rec-1",
          yarnName: "150D",
          yarnType: "polyester",
          timeMinutes: 45,
          temperatureC: 130,
          liquorRatio: "1:10",
          bathPh: "5.5",
          targetBatchKg: 100,
          steps: "",
          version: 1,
          updatedAt: "2026-11-26T09:00:00.000Z",
          items: [{ name: "Blue R", role: "dye", gramsPerKg: 2 }],
        },
      ]),
      is_dark: 0,
      version: 1,
      updated_at: "2026-11-26T09:00:00.000Z",
      deleted_at: null,
    };

    const saveDb = database([
      begin,
      ...writeAuthority(auth.userId),
      ...stockOpPending("color-recipe.save", opRef.id),
      {
        query: /^select .* `recipes`.* from `colors`.*for update$/,
        row: colorRow,
      },
      {
        query: /^select `key`, `last_version` from `history_version_counters`/,
      },
      {
        query: /^select `value` from `app_settings`/,
        row: { value: JSON.stringify({ phase: "done" }) },
      },
      { query: /^insert into `history_version_counters`/ },
      {
        query:
          /^select `key`, `last_version` from `history_version_counters`.*for update$/,
        rows: [
          { key: "color_recipe:7:color-1rec-1", last_version: 1 },
          { key: "color_recipe:7:color-1rec-2", last_version: 0 },
        ],
      },
      { query: /^insert into `history_version_counters`/ },
      { query: /^update `colors`/ },
      ...historySteps(1),
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    await expect(
      saveColorRecipe(
        saveDb.db,
        auth,
        {
          colorId: "color-1",
          expectedVersion: null,
          shadeName: "Royal Blue",
          shadeCode: "RB-1",
          isDark: false,
          recipe: {
            id: "rec-2",
            version: 1,
            yarnName: "300D",
            yarnType: "polyester",
            labDipRef: "115/10",
            timeMinutes: 60,
            temperatureC: 130,
            liquorRatio: "1:10",
            bathPh: "5.5",
            targetBatchKg: 100,
            steps: "Hold 30m",
            items: [{ name: "Acid", role: "auxiliary", gramsPerKg: 1.5 }],
          },
        },
        opRef,
      ),
    ).resolves.toEqual({ id: "color-1" });
    saveDb.done();

    const deleteDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* `recipes`.* from `colors`.*for update$/,
        row: colorRow,
      },
      {
        query: /^select `key`, `last_version` from `history_version_counters`/,
        row: { key: "color_recipe:7:color-1rec-1", last_version: 1 },
      },
      { query: /^insert into `history_version_counters`/ },
      {
        query:
          /^select `key`, `last_version` from `history_version_counters`.*for update$/,
        row: { key: "color_recipe:7:color-1rec-1", last_version: 1 },
      },
      { query: /^update `colors`/ },
      ...historySteps(1),
      { query: /^insert into `operation_records`/ },
      commit,
    ]);
    await deleteColorRecipe(deleteDb.db, auth, {
      colorId: "color-1",
      recipeId: "rec-1",
      version: 1,
    });
    deleteDb.done();

    const binRow = {
      id: "bin-rec-1",
      kind: "color_recipe",
      company_id: null,
      date: "2026-11-26",
      deleted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      data: JSON.stringify({
        colorId: "color-1",
        shadeName: "Royal Blue",
        recipe: JSON.parse(String(colorRow.recipes))[0],
      }),
    };
    const restoreDb = database([
      begin,
      ...writeAuthority(auth.userId),
      {
        query: /^select .* from `operation_records`.*for update$/,
        row: binRow,
      },
      {
        query: /^select .* `recipes`.* from `colors`.*for update$/,
        row: { ...colorRow, recipes: "[]" },
      },
      {
        query: /^select `key`, `last_version` from `history_version_counters`/,
        row: { key: "color_recipe:7:color-1rec-1", last_version: 1 },
      },
      { query: /^insert into `history_version_counters`/ },
      {
        query:
          /^select `key`, `last_version` from `history_version_counters`.*for update$/,
        row: { key: "color_recipe:7:color-1rec-1", last_version: 1 },
      },
      { query: /^insert into `history_version_counters`/ },
      { query: /^update `colors`/ },
      ...historySteps(1),
      { query: /^delete from `operation_records`/ },
      commit,
    ]);
    await restoreColorRecipe(restoreDb.db, auth, "bin-rec-1");
    restoreDb.done();
  });
});
