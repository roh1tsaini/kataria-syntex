import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { object, string } from "zod";
import {
  cleanupStockOperations,
  executeStockOperation,
  getStockOperation,
  isExpiredIntentResolutionWindow,
  OperationError,
  resolveStockOperationLookup,
} from "./stock-operation";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  changed?: number;
  inspect?: (body: { query: string; args?: unknown }) => void;
};
function fixture(steps: Step[]) {
  let index = 0;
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
        throw new Error("bad fixture");
      const step = steps[index++];
      if (!step) throw new Error("unexpected query");
      expect(body.query).toMatch(step.query);
      step.inspect?.({ query: body.query });
      const fields =
        /^select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        {
          rows: step.row
            ? [
                fields.map((field) =>
                  step.row?.[field] == null ? null : String(step.row[field]),
                ),
              ]
            : [],
          types: fields.map((name) => ({
            name,
            type: typeof step.row?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "test-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(index).toBe(steps.length),
  };
}
const begin = { query: /^BEGIN$/ },
  commit = { query: /^COMMIT$/ },
  rollback = { query: /^ROLLBACK$/ };
const select = { query: /^select .* from `stock_operations`/ };
const insert = { query: /^insert into `stock_operations`/ };
const update = { query: /^update `stock_operations`/, changed: 1 };
const intent = () => ({
  userId: "owner",
  id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4",
  createdAt: new Date().toISOString(),
  scope: "packing.save",
  payload: { a: 1, b: 2 },
});
const schema = object({ id: string() });
async function operationRow(i: ReturnType<typeof intent>): Promise<Row> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      '{"payload":{"a":1,"b":2},"scope":"packing.save"}',
    ),
  );
  const requestHash = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return {
    user_id: i.userId,
    id: i.id,
    created_at: i.createdAt,
    expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
    scope: i.scope,
    request_hash: requestHash,
    state: "committed",
    result_version: 1,
    result: '{"id":"saved"}',
  };
}
describe("stock operation TiDB transaction", () => {
  test("commits work once, stores only hash and returns reordered duplicate", async () => {
    const i = intent();
    let calls = 0;
    const first = fixture([
      begin,
      select,
      {
        ...insert,
        inspect: (body) => {
          expect(JSON.stringify(body)).not.toContain('"a":1');
        },
      },
      update,
      commit,
    ]);
    expect(
      await first.db.transaction((tx) =>
        executeStockOperation(tx, i, schema, async () => {
          calls++;
          return { id: "saved" };
        }),
      ),
    ).toEqual({ id: "saved" });
    first.done();
    const second = fixture([
      begin,
      { ...select, row: await operationRow(i) },
      commit,
    ]);
    expect(
      await second.db.transaction((tx) =>
        executeStockOperation(
          tx,
          { ...i, payload: { b: 2, a: 1 } },
          schema,
          async () => {
            calls++;
            return { id: "other" };
          },
        ),
      ),
    ).toEqual({ id: "saved" });
    expect(calls).toBe(1);
    second.done();
  });
  test("changed scope, body or original timestamp conflicts before work", async () => {
    const i = intent();
    const row = await operationRow(i);
    for (const modified of [
      { ...i, scope: "job_work_send.save" },
      { ...i, payload: { a: 2, b: 2 } },
      { ...i, createdAt: new Date(Date.parse(i.createdAt) - 1).toISOString() },
    ]) {
      const f = fixture([begin, { ...select, row }, rollback]);
      await expect(
        f.db.transaction((tx) =>
          executeStockOperation(tx, modified, schema, async () => {
            throw new Error("must not run");
          }),
        ),
      ).rejects.toMatchObject({ code: "operation_conflict" });
      f.done();
    }
  });
  test("failed work or lost completion rolls back", async () => {
    for (const lost of [false, true]) {
      const f = fixture([
        begin,
        select,
        insert,
        ...(lost ? [{ ...update, changed: 0 }] : []),
        rollback,
      ]);
      await expect(
        f.db.transaction((tx) =>
          executeStockOperation(tx, intent(), schema, async () => {
            if (!lost) throw new Error("work failed");
            return { id: "saved" };
          }),
        ),
      ).rejects.toThrow();
      f.done();
    }
  });
  test("lookup returns committed result or unknown and scopes queries to user", async () => {
    const i = intent();
    const row = await operationRow(i);
    const f = fixture([
      {
        ...select,
        row,
        inspect: (body) => expect(JSON.stringify(body)).toContain("owner"),
      },
      select,
    ]);
    expect(await getStockOperation(f.db, i.userId, i.id)).toEqual({
      status: "committed",
      scope: i.scope,
      result: { id: "saved" },
      createdAt: i.createdAt,
    });
    expect(await getStockOperation(f.db, "other", i.id)).toEqual({
      status: "unknown",
    });
    f.done();
  });
  test("rejects stale, oversized and unsupported input before database work", async () => {
    // A stale intent with no operation record is looked up first, then expires.
    const stale = fixture([begin, select, rollback]);
    await expect(
      stale.db.transaction((tx) =>
        executeStockOperation(
          tx,
          {
            ...intent(),
            createdAt: new Date(Date.now() - 86401000).toISOString(),
          },
          schema,
          async () => ({ id: "saved" }),
        ),
      ),
    ).rejects.toMatchObject({ code: "operation_expired" });
    stale.done();
    const f = fixture([begin, rollback, begin, rollback]);
    for (const i of [
      { ...intent(), payload: "x".repeat(131073) },
      { ...intent(), payload: { x: undefined } },
    ]) {
      await expect(
        f.db.transaction((tx) =>
          executeStockOperation(tx, i, schema, async () => ({ id: "saved" })),
        ),
      ).rejects.toBeInstanceOf(OperationError);
    }
    f.done();
  });
  test("a committed operation record replays past 24 hours instead of expiring", async () => {
    const i = {
      ...intent(),
      createdAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    };
    let calls = 0;
    const f = fixture([
      begin,
      { ...select, row: await operationRow(i) },
      commit,
    ]);
    expect(
      await f.db.transaction((tx) =>
        executeStockOperation(tx, i, schema, async () => {
          calls++;
          return { id: "other" };
        }),
      ),
    ).toEqual({ id: "saved" });
    expect(calls).toBe(0);
    f.done();
  });
  test("cleanup selects at most 100 using expiry index order and deletes selected keys only", async () => {
    const f = fixture([
      {
        query: /^select .* from `stock_operations`.*order by .* limit 100$/,
        row: { user_id: "owner", id: intent().id },
        inspect: (body) => expect(JSON.stringify(body)).toContain("100"),
      },
      { query: /^delete from `stock_operations`/, changed: 1 },
    ]);
    expect(await cleanupStockOperations(f.db, 500)).toBe(1);
    f.done();
  });
  test("expired-intent window strictly requires 24h+1m < age < 29d and resolves read-only under tx", async () => {
    const now = Date.parse("2026-11-26T12:00:00.000Z");
    const minAge = 86_400_000 + 60_000;
    const maxAge = 29 * 86_400_000;
    expect(
      isExpiredIntentResolutionWindow(
        new Date(now - minAge).toISOString(),
        now,
      ),
    ).toBe(false);
    expect(
      isExpiredIntentResolutionWindow(
        new Date(now - minAge - 1).toISOString(),
        now,
      ),
    ).toBe(true);
    expect(
      isExpiredIntentResolutionWindow(
        new Date(now - maxAge + 1).toISOString(),
        now,
      ),
    ).toBe(true);
    expect(
      isExpiredIntentResolutionWindow(
        new Date(now - maxAge).toISOString(),
        now,
      ),
    ).toBe(false);

    const expiredAt = new Date(Date.now() - minAge - 60_000).toISOString();
    const id = intent().id;
    const currentRead = {
      query: /^select .* from `stock_operations`.*for update$/,
    };
    const fMissing = fixture([begin, currentRead, commit]);
    expect(
      await fMissing.db.transaction((tx) =>
        resolveStockOperationLookup(tx, "owner", id, expiredAt),
      ),
    ).toEqual({ status: "not_saved", createdAt: expiredAt });
    fMissing.done();

    const committed = await operationRow({ ...intent(), createdAt: expiredAt });
    const fPending = fixture([
      begin,
      { ...currentRead, row: { ...committed, state: "pending", result: null } },
      commit,
    ]);
    expect(
      await fPending.db.transaction((tx) =>
        resolveStockOperationLookup(tx, "owner", id, expiredAt),
      ),
    ).toEqual({ status: "unknown" });
    fPending.done();

    const fCommitted = fixture([
      begin,
      { ...currentRead, row: committed },
      commit,
    ]);
    expect(
      await fCommitted.db.transaction((tx) =>
        resolveStockOperationLookup(tx, "owner", id, expiredAt),
      ),
    ).toMatchObject({ status: "committed", result: { id: "saved" } });
    fCommitted.done();
  });
});
