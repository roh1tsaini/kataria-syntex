import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { RAW_STOCK_CHECK_OPERATION_SCOPE } from "@kataria-syntex/shared";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import {
  checkRawStock,
  correctRawReceiptWeight,
  guardOrdinaryRawEdit,
} from "./raw-stock-actions";
import { lockRawSnapshot } from "./raw-material-data";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  inspect?: (query: string) => void;
  changed?: number;
};
function database(steps: Step[]) {
  let cursor = 0;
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
        throw new Error("invalid_test_request");
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query: ${body.query}`);
      expect(body.query).toMatch(step.query);
      step.inspect?.(body.query);
      const fields =
        /select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        {
          rows: step.row
            ? [
                fields.map((field) => {
                  const value = step.row?.[field];
                  return value === undefined || value === null
                    ? null
                    : String(value);
                }),
              ]
            : [],
          types: fields.map((name) => ({
            name,
            type: typeof step.row?.[name] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 1,
        },
        { headers: { "TiDB-Session": "stock-test-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}
const auth = fixtureAuth("user");
const operation = {
  id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4",
  createdAt: new Date().toISOString(),
};
const source: Row = {
  batch_id: "batch",
  company_id: "company",
  owner_id: "company",
  entry_kind: "receipt",
  lot_no: "L-1",
  kg: 80,
  allocated_kg: 90,
  stock_revision: 7,
  quantity_review_required: 0,
  all_material_moved: 0,
  date: "2026-11-01",
  supplier_id: null,
  gross_kg: null,
  tare_kg: null,
  bags: null,
  each_bag_kg: null,
  cones: null,
  boxes: null,
  notes: null,
  denier: null,
  do_no: null,
  supplier_challan_no: null,
  invoice_no: null,
  credit_note_with_stock: 0,
};
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const lock: Step = {
  query: /^select .* from `raw_entries`.*for update$/,
  row: source,
};
function start(row?: Row): Step[] {
  return [
    begin,
    ...writeAuthority(auth.userId),
    { query: /^select .* from `stock_operations`.*for update$/, row },
    ...(row ? [] : [{ query: /^insert into `stock_operations`/ }]),
  ];
}
function history(): Step[] {
  return [
    { query: /^select .* from `history`.*limit/ },
    { query: /^insert into `history_version_counters`/ },
    {
      query: /^select .* from `history_version_counters`.*for update$/,
      row: { last_version: 1 },
    },
    { query: /^insert into `history_version_counters`/ },
    { query: /^insert into `history`/ },
  ];
}
const checkRow: Row = {
  id: "previous-check",
  batch_id: "batch",
  kind: "physical_check",
  stock_revision: 6,
  user_id: "user",
  at: "2026-11-07T09:00:00.000Z",
  evidence: JSON.stringify({
    kind: "physical_check",
    remainingKg: 20,
    allocatedKgAtCheck: 90,
  }),
};

describe("raw stock mutations", () => {
  test("80 received, 90 moved, checked20 releases only20 and retains paper discrepancy", async () => {
    const { db, done } = database([
      ...start(),
      lock,
      {
        query: /^insert into `raw_stock_evidence`/,
        inspect: (query) => {
          expect(query).toContain("physical_check");
          expect(query).toContain("allocatedKgAtCheck");
        },
      },
      {
        query: /^update `batches`/,
        inspect: (query) => {
          expect(query).toContain("`stock_revision` = 8");
          expect(query).not.toContain("`allocated_kg` =");
        },
      },
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    const result = await checkRawStock(
      db,
      auth,
      "entry",
      { remainingKg: 20, expectedRevision: 7 },
      operation,
    );
    expect(result.stock).toMatchObject({
      stockRevision: 8,
      receiptRemainingKg: -10,
      availableKg: 20,
      differenceKg: 30,
      requiresCheck: false,
    });
    expect(result.record.evidence).toEqual({
      kind: "physical_check",
      remainingKg: 20,
      allocatedKgAtCheck: 90,
    });
    done();
  });

  test("stale check rolls back before evidence or source writes", async () => {
    const { db, done } = database([...start(), lock, rollback]);
    await expect(
      checkRawStock(
        db,
        auth,
        "entry",
        { remainingKg: 20, expectedRevision: 6 },
        operation,
      ),
    ).rejects.toMatchObject({ code: "stock_revision_conflict" });
    done();
  });

  test.each([0, 12])(
    "a check of %pkg only reopens a closed source when positive",
    async (remainingKg) => {
      const { db, done } = database([
        ...start(),
        {
          ...lock,
          row: {
            ...source,
            all_material_moved: 1,
            quantity_review_required: 1,
          },
        },
        { query: /^insert into `raw_stock_evidence`/ },
        { query: /^update `batches`/ },
        { query: /^update `stock_operations`/ },
        commit,
      ]);
      const result = await checkRawStock(
        db,
        auth,
        "entry",
        { remainingKg, expectedRevision: 7 },
        operation,
      );
      expect(result.stock.availableKg).toBe(remainingKg);
      expect(result.stock.allMaterialMoved).toBe(remainingKg === 0);
      expect(result.stock.requiresCheck).toBe(false);
      done();
    },
  );

  test("used receipt correction is evidence, not a fabricated movement", async () => {
    const { db, done } = database([
      ...start(),
      { ...lock, row: { ...source, kg: 100 } },
      { query: /^select .* from `raw_stock_evidence`.*for update$/ },
      { query: /^insert into `raw_stock_evidence`/ },
      { query: /^update `raw_entries`/ },
      { query: /^update `batches`/ },
      ...history(),
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    const result = await correctRawReceiptWeight(
      db,
      auth,
      "entry",
      {
        netKg: 80,
        grossKg: null,
        tareKg: null,
        reason: "Supplier document corrected",
        expectedRevision: 7,
      },
      operation,
    );
    expect(result.stock).toMatchObject({
      receiptKg: 80,
      receiptRemainingKg: -10,
      availableKg: 0,
      requiresCheck: true,
    });
    expect(result.record.evidence).toMatchObject({
      kind: "weight_correction",
      before: { netKg: 100 },
      after: { netKg: 80 },
      reason: "Supplier document corrected",
    });
    done();
  });

  test.each([false, true])(
    "clearing a used weight preserves valid checks: check=%p",
    async (hasCheck) => {
      const { db, done } = database([
        ...start(),
        lock,
        {
          query: /^select .* from `raw_stock_evidence`.*for update$/,
          row: hasCheck ? checkRow : undefined,
        },
        { query: /^insert into `raw_stock_evidence`/ },
        { query: /^update `raw_entries`/ },
        { query: /^update `batches`/ },
        ...history(),
        { query: /^update `stock_operations`/ },
        commit,
      ]);
      const result = await correctRawReceiptWeight(
        db,
        auth,
        "entry",
        {
          netKg: null,
          grossKg: null,
          tareKg: null,
          reason: "Document weight not reliable",
          expectedRevision: 7,
        },
        operation,
      );
      expect(result.stock.availableKg).toBe(hasCheck ? 20 : 0);
      expect(result.stock.requiresCheck).toBe(!hasCheck);
      done();
    },
  );

  test("the exact saved operation replays without locking or refilling a source", async () => {
    const first = database([
      ...start(),
      lock,
      { query: /^insert into `raw_stock_evidence`/ },
      { query: /^update `batches`/ },
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    const input = { remainingKg: 20, expectedRevision: 7 };
    const result = await checkRawStock(
      first.db,
      auth,
      "entry",
      input,
      operation,
    );
    first.done();
    const encoded = JSON.stringify({
      payload: { entryId: "entry", expectedRevision: 7, remainingKg: 20 },
      scope: RAW_STOCK_CHECK_OPERATION_SCOPE,
    });
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(encoded),
    );
    const requestHash = Array.from(new Uint8Array(digest), (value) =>
      value.toString(16).padStart(2, "0"),
    ).join("");
    const saved: Row = {
      user_id: auth.userId,
      id: operation.id,
      created_at: operation.createdAt,
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      scope: RAW_STOCK_CHECK_OPERATION_SCOPE,
      request_hash: requestHash,
      state: "committed",
      result_version: 1,
      result: JSON.stringify(result),
    };
    const replay = database([...start(saved), commit]);
    expect(
      await checkRawStock(replay.db, auth, "entry", input, operation),
    ).toEqual(result);
    replay.done();
    const conflict = database([...start(saved), rollback]);
    await expect(
      checkRawStock(
        conflict.db,
        auth,
        "entry",
        { ...input, remainingKg: 21 },
        operation,
      ),
    ).rejects.toMatchObject({ code: "operation_conflict" });
    conflict.done();
  });

  test("ordinary edits cannot bypass a used measurement correction", async () => {
    const { db, done } = database([
      begin,
      lock,
      { query: /^select .* from `raw_stock_evidence`.*for update$/ },
      rollback,
    ]);
    await expect(
      db.transaction(async (tx) => {
        const current = await lockRawSnapshot(tx, "entry");
        await guardOrdinaryRawEdit(tx, current, {
          ...current.snapshot,
          netKg: 100,
        });
      }),
    ).rejects.toMatchObject({ code: "weight_correction_required" });
    done();
  });

  test.each([{ ownerId: "another-owner" }, { denier: "another-quality" }])(
    "used stock keeps its identity: %j",
    async (change) => {
      const { db, done } = database([
        begin,
        lock,
        { query: /^select .* from `raw_stock_evidence`.*for update$/ },
        rollback,
      ]);
      await expect(
        db.transaction(async (tx) => {
          const current = await lockRawSnapshot(tx, "entry");
          await guardOrdinaryRawEdit(tx, current, {
            ...current.snapshot,
            ...change,
          });
        }),
      ).rejects.toMatchObject({ code: "stock_already_moved" });
      done();
    },
  );

  test("first measuring an unweighed used source remains an observation", async () => {
    const { db, done } = database([
      begin,
      { ...lock, row: { ...source, kg: null } },
      { query: /^select .* from `raw_stock_evidence`.*for update$/ },
      commit,
    ]);
    await db.transaction(async (tx) => {
      const current = await lockRawSnapshot(tx, "entry");
      await guardOrdinaryRawEdit(tx, current, {
        ...current.snapshot,
        netKg: 120,
      });
    });
    done();
  });
});
