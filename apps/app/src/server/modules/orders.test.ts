import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { challanRecordSchema } from "@kataria-syntex/shared/challan";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import { financialYearKey } from "@kataria-syntex/shared/print-format";
import { indiaToday } from "@kataria-syntex/shared/india-time";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import {
  changeOrderStatus,
  createOrder,
  deleteOrder,
  saveOrderNumbering,
  updateOrder,
} from "./orders-actions";
import {
  checkDuplicateOrders,
  getOrder,
  getOrderNumbering,
  listOrderOptions,
  listOrders,
} from "./orders";

type Row = Record<string, string | number | null>;
type Step = { query: RegExp; rows?: Row[]; inspect?: (query: string) => void };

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
      )
        throw new Error("invalid_test_request");
      const query = body.query;
      queries.push(query);
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query #${cursor}: ${query}`);
      expect(query).toMatch(step.query);
      step.inspect?.(query);
      const rows = step.rows ?? [];
      const rawSelect = /^select (.+?) from /i.exec(query)?.[1] ?? "";
      const parts: string[] = [];
      let depth = 0;
      let start = 0;
      for (let i = 0; i < rawSelect.length; i++) {
        const character = rawSelect[i];
        if (character === "(") depth++;
        else if (character === ")") depth--;
        else if (depth === 0 && rawSelect.startsWith(", ", i)) {
          parts.push(rawSelect.slice(start, i));
          start = i + 2;
        }
      }
      parts.push(rawSelect.slice(start));
      const fields = parts.map((field) => {
        const trimmed = field.trim();
        const alias = /\bas\s+`([^`]+)`$/i.exec(trimmed)?.[1];
        if (alias) return alias;
        if (trimmed === "`colors`.`name`") return "color_name";
        return [...trimmed.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? trimmed;
      });
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) =>
              row[field] == null ? null : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "DOUBLE" : "VARCHAR",
          })),
          rowsAffected: 1,
        },
        { headers: { "TiDB-Session": "orders-test-session" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    queries,
    done: () => expect(cursor).toBe(steps.length),
  };
}

const auth = fixtureAuth("user");
const start: Step[] = [
  { query: /^BEGIN$/ },
  ...writeAuthority(auth.userId).map(({ query, row }) => ({
    query,
    rows: [row],
  })),
];
const rollback: Step = { query: /^ROLLBACK$/ };
const commit: Step = { query: /^COMMIT$/ };
const historyInsert: Step = { query: /^insert into `change_history`/ };
const operationStart: Step[] = [
  { query: /^select .* from `stock_operations`.*for update$/ },
  { query: /^insert into `stock_operations`/ },
];
const timestamp = "2026-11-01T00:00:00.000Z";

const entry = {
  partyId: "party",
  deliveryLocationId: null,
  denier: "75D",
  colorId: null,
  jobWorkerId: null,
  targetKg: null,
  targetCones: null,
  notes: null,
};

const createInput = {
  companyId: "company",
  date: "2026-11-01",
  orders: [entry],
};

const operation = {
  id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4",
  createdAt: new Date().toISOString(),
};

function orderRow(
  id: string,
  number: number,
  status = "open",
  overrides: Partial<Row> = {},
): Row {
  return {
    id,
    company_id: "company",
    order_no: `ORD-${number}`,
    number,
    date: "2026-11-01",
    party_id: "party",
    delivery_location_id: null,
    delivery_location_address: null,
    denier: "75D",
    color_id: null,
    job_worker_id: null,
    target_kg: null,
    target_cones: null,
    notes: null,
    status,
    status_reason: null,
    status_changed_at: null,
    finished_by: null,
    revision: 1,
    sent_cones: 0,
    sent_kg: 0,
    to_send_cones: null,
    to_send_kg: null,
    pending_cones: 0,
    pending_kg: 0,
    good_cones: 0,
    good_kg: 0,
    ready_cones: 0,
    ready_kg: 0,
    rejected_cones: 0,
    rejected_open_cones: 0,
    lost_cones: 0,
    lost_kg: 0,
    delivered_cones: 0,
    delivered_kg: 0,
    weighed_sent_kg: null,
    weighed_returned_kg: null,
    counted: 1,
    has_return: 0,
    has_open_lot: 0,
    need_to_send: 1,
    need_at_worker: 0,
    need_ready: 0,
    stage:
      status === "cancelled"
        ? "cancelled"
        : status === "completed"
          ? "finished"
          : "not_sent",
    created_by: "user",
    created_at: timestamp,
    updated_at: timestamp,
    deleted_at: null,
    ...overrides,
  };
}

const partyRead: Step = {
  query: /^select .* from `parties`/,
  rows: [{ id: "party", name: "Customer" }],
};

const orderLock: Step = {
  query: /^select .* from `orders`.*for update$/,
  rows: [orderRow("order", 1, "open", { revision: 2 })],
};

const recalcEmptySteps: Step[] = [
  {
    query: /^select .* from `orders` where/,
    rows: [
      { id: "order", status: "open", target_cones: null, target_kg: null },
    ],
  },
  { query: /^select .* from `job_work_lot_orders`/, rows: [] },
  { query: /^select .* from `delivery_lines`/, rows: [] },
  { query: /^update `orders` set / },
];

describe("order transactions", () => {
  test("unknown denier rolls back before allocating an order number", async () => {
    const fixture = database([
      ...start,
      ...operationStart,
      {
        query: /^select .* from `companies`.*for update$/,
        rows: [{ id: "company" }],
      },
      { query: /^select .* from `qualities`/, rows: [{ name: "100D" }] },
      rollback,
    ]);
    await expect(
      createOrder(fixture.db, auth, createInput, operation),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "orders",
    });
    fixture.done();
  });

  test("unknown job worker rolls back before allocating an order number", async () => {
    const fixture = database([
      ...start,
      ...operationStart,
      {
        query: /^select .* from `companies`.*for update$/,
        rows: [{ id: "company" }],
      },
      { query: /^select .* from `qualities`/, rows: [{ name: "75D" }] },
      {
        query: /^select .* from `parties`.*for update$/,
        rows: [{ id: "party" }],
      },
      {
        query: /^select .* from `parties`/,
        inspect: (query) => expect(query).toContain("'missing-worker'"),
        rows: [],
      },
      rollback,
    ]);
    await expect(
      createOrder(
        fixture.db,
        auth,
        {
          ...createInput,
          orders: [{ ...entry, jobWorkerId: "missing-worker" }],
        },
        operation,
      ),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "orders",
    });
    fixture.done();
  });

  test("foreign delivery location rolls back before allocating an order number", async () => {
    const fixture = database([
      ...start,
      ...operationStart,
      {
        query: /^select .* from `companies`.*for update$/,
        rows: [{ id: "company" }],
      },
      { query: /^select .* from `qualities`/, rows: [{ name: "75D" }] },
      {
        query: /^select .* from `parties`.*for update$/,
        rows: [{ id: "party" }],
      },
      {
        query: /^select .* from `locations`/,
        inspect: (query) => {
          expect(query).toContain("party_id");
          expect(query).toContain("foreign");
        },
      },
      rollback,
    ]);
    await expect(
      createOrder(
        fixture.db,
        auth,
        {
          ...createInput,
          orders: [{ ...entry, deliveryLocationId: "foreign" }],
        },
        operation,
      ),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "deliveryLocationId",
    });
    fixture.done();
  });

  test("bad later entry in a multi-order save rolls back with no number taken", async () => {
    const fixture = database([
      ...start,
      ...operationStart,
      {
        query: /^select .* from `companies`.*for update$/,
        rows: [{ id: "company" }],
      },
      { query: /^select .* from `qualities`/, rows: [{ name: "75D" }] },
      {
        query: /^select .* from `parties`.*for update$/,
        rows: [{ id: "party" }],
      },
      {
        query: /^select .* from `colors`/,
        rows: [],
      },
      rollback,
    ]);
    await expect(
      createOrder(
        fixture.db,
        auth,
        {
          companyId: "company",
          date: "2026-11-01",
          orders: [
            { ...entry, denier: "75D" },
            { ...entry, denier: "75D", colorId: "missing-color" },
          ],
        },
        operation,
      ),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "orders",
    });
    expect(
      fixture.queries.some((query) =>
        query.includes("from `operation_sequences`"),
      ),
    ).toBe(false);
    expect(
      fixture.queries.some((query) => query.startsWith("insert into `orders`")),
    ).toBe(false);
    fixture.done();
  });

  test("order actions reject an order from another firm", async () => {
    const wrongLock: Step = {
      query: /^select .* from `orders`.*for update$/,
      inspect: (query) => {
        expect(query).toContain("`orders`.`company_id` = 'firm-b'");
      },
    };
    const update = database([...start, wrongLock, rollback]);
    await expect(
      updateOrder(update.db, auth, "firm-b", "order", {
        date: "2026-11-01",
        ...entry,
        revision: 2,
      }),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    update.done();

    const status = database([...start, wrongLock, rollback]);
    await expect(
      changeOrderStatus(status.db, auth, "firm-b", "order", {
        status: "completed",
        reason: null,
        revision: 2,
      }),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    status.done();

    const deletion = database([...start, wrongLock, rollback]);
    await expect(
      deleteOrder(deletion.db, auth, "firm-b", "order", 2),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    deletion.done();
  });

  test("stale update, status change and delete reject before writing", async () => {
    const update = database([...start, orderLock, rollback]);
    await expect(
      updateOrder(update.db, auth, "company", "order", {
        date: "2026-11-01",
        ...entry,
        revision: 1,
      }),
    ).rejects.toMatchObject({ code: "order_revision_conflict", status: 409 });
    update.done();

    const status = database([...start, orderLock, rollback]);
    await expect(
      changeOrderStatus(status.db, auth, "company", "order", {
        status: "completed",
        reason: null,
        revision: 1,
      }),
    ).rejects.toMatchObject({ code: "order_revision_conflict", status: 409 });
    status.done();

    const deletion = database([...start, orderLock, rollback]);
    await expect(
      deleteOrder(deletion.db, auth, "company", "order", 1),
    ).rejects.toMatchObject({ code: "order_revision_conflict", status: 409 });
    deletion.done();
  });

  test("multi-order create takes consecutive numbers, advances both counters, and replays or conflicts on operation", async () => {
    let requestHash = "";
    const batchInput = {
      companyId: "company",
      date: "2026-11-01",
      orders: [
        { ...entry, targetCones: 10 },
        { ...entry, targetCones: 20 },
        { ...entry, targetCones: 30 },
      ],
    };
    const fixture = database([
      ...start,
      { query: /^select .* from `stock_operations`.*for update$/ },
      {
        query: /^insert into `stock_operations`/,
        inspect: (query) => {
          requestHash = query.match(/[a-f0-9]{64}/)?.[0] ?? "";
        },
      },
      {
        query: /^select .* from `companies`.*for update$/,
        rows: [{ id: "company" }],
      },
      { query: /^select .* from `qualities`/, rows: [{ name: "75D" }] },
      {
        query: /^select .* from `parties`.*for update$/,
        rows: [{ id: "party" }],
      },
      { query: /^select .* from `order_numbering`.*for update$/, rows: [] },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        rows: [{ next_number: 5 }],
      },
      {
        query: /^insert into `operation_sequences`.*greatest/i,
        inspect: (query) => {
          expect(query).toContain("'ORDER'");
          expect(query).toContain("''");
          expect(query).toContain("'2026-27'");
          expect(query).toContain(", 8");
        },
      },
      {
        query: /^insert into `orders`/,
        inspect: (query) => {
          expect(query).toContain("'ORD-5'");
          expect(query).toContain("'ORD-6'");
          expect(query).toContain("'ORD-7'");
        },
      },
      partyRead,
      historyInsert,
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    const saved = await createOrder(fixture.db, auth, batchInput, operation);
    expect(saved.orders.map((order) => order.orderNo)).toEqual([
      "ORD-5",
      "ORD-6",
      "ORD-7",
    ]);
    expect(saved.orders.map((order) => order.targetCones)).toEqual([
      10, 20, 30,
    ]);
    fixture.done();

    const receipt = {
      created_at: operation.createdAt,
      scope: "order_create",
      request_hash: requestHash,
      state: "committed",
      result_version: 1,
      result: JSON.stringify(saved),
    };
    const replay = database([
      ...start,
      {
        query: /^select .* from `stock_operations`.*for update$/,
        rows: [receipt],
      },
      commit,
    ]);
    expect(await createOrder(replay.db, auth, batchInput, operation)).toEqual(
      saved,
    );
    replay.done();

    const conflict = database([
      ...start,
      {
        query: /^select .* from `stock_operations`.*for update$/,
        rows: [receipt],
      },
      rollback,
    ]);
    await expect(
      createOrder(
        conflict.db,
        auth,
        { ...batchInput, date: "2026-11-02" },
        operation,
      ),
    ).rejects.toMatchObject({ code: "operation_conflict", status: 409 });
    conflict.done();
  });

  test("concurrent creates serialize under the company row lock and get non-overlapping numbers", async () => {
    let companyLocked = false;
    let waitForFirstRelease!: () => void;
    let releaseFirst = () => {};
    let nextNumber = 1;
    const allocated: string[] = [];
    const sessionLock = new Map<string, number>();
    let sessionSeq = 0;

    // Simulates TiDB's FOR UPDATE lock on `companies`: only one transaction holds it at a time.
    const client = connect({
      host: "database.example.invalid",
      username: "test",
      password: "test",
      database: "test",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query: string;
        };
        const query = body.query;
        const incomingSession = init?.headers?.["TiDB-Session"];
        const session =
          typeof incomingSession === "string" && incomingSession !== ""
            ? incomingSession
            : `concurrent-${++sessionSeq}`;

        if (/^select .* from `companies`.*for update$/.test(query)) {
          while (companyLocked) {
            await new Promise<void>((resolve) => {
              waitForFirstRelease = resolve;
            });
          }
          companyLocked = true;
          sessionLock.set(session, 1);
          return Response.json(
            {
              rows: [["company"]],
              types: [{ name: "id", type: "VARCHAR" }],
              rowsAffected: 1,
            },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (query === "COMMIT" || query === "ROLLBACK") {
          if (sessionLock.has(session)) {
            sessionLock.delete(session);
            companyLocked = false;
            releaseFirst();
            waitForFirstRelease?.();
          }
          return Response.json(
            { rows: [], types: [], rowsAffected: 0 },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (/^select `next_number` from `operation_sequences`/.test(query)) {
          return Response.json(
            {
              rows: [[String(nextNumber)]],
              types: [{ name: "next_number", type: "INT" }],
              rowsAffected: 1,
            },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (/^insert into `operation_sequences`.*greatest/i.test(query)) {
          const matches = [...query.matchAll(/, (\d+)\)/g)];
          const updated = Number(matches.at(-1)?.[1] ?? nextNumber);
          nextNumber = Math.max(nextNumber, updated);
          // Yield while holding the company lock so the second save collides if unlocked.
          await new Promise<void>((resolve) => {
            if (allocated.length === 0) {
              releaseFirst = resolve;
              setTimeout(resolve, 10);
            } else {
              resolve();
            }
          });
          return Response.json(
            { rows: [], types: [], rowsAffected: 1 },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (/^insert into `orders`/.test(query)) {
          for (const match of query.matchAll(/'(ORD-\d+)'/g)) {
            if (match[1]) allocated.push(match[1]);
          }
          return Response.json(
            { rows: [], types: [], rowsAffected: 1 },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (/^select .* from `users`/.test(query)) {
          return Response.json(
            {
              rows: [
                [
                  auth.userId,
                  "Test user",
                  "+910000000001",
                  "test@example.com",
                  "active",
                  "1",
                ],
              ],
              types: [
                { name: "id", type: "VARCHAR" },
                { name: "name", type: "VARCHAR" },
                { name: "phone", type: "VARCHAR" },
                { name: "email", type: "VARCHAR" },
                { name: "status", type: "VARCHAR" },
                { name: "auth_version", type: "INT" },
              ],
              rowsAffected: 1,
            },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (/^select .* from `devices`/.test(query)) {
          return Response.json(
            {
              rows: [["test-device", null, timestamp]],
              types: [
                { name: "id", type: "VARCHAR" },
                { name: "revoked_at", type: "VARCHAR" },
                { name: "last_seen_at", type: "VARCHAR" },
              ],
              rowsAffected: 1,
            },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (/^select .* from `sessions`/.test(query)) {
          return Response.json(
            {
              rows: [["test-session", null, "2099-01-01T00:00:00.000Z"]],
              types: [
                { name: "id", type: "VARCHAR" },
                { name: "revoked_at", type: "VARCHAR" },
                { name: "expires_at", type: "VARCHAR" },
              ],
              rowsAffected: 1,
            },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (/^select .* from `qualities`/.test(query)) {
          return Response.json(
            {
              rows: [["75D"]],
              types: [{ name: "name", type: "VARCHAR" }],
              rowsAffected: 1,
            },
            { headers: { "TiDB-Session": session } },
          );
        }
        if (/^select .* from `parties`/.test(query)) {
          const checkingDeleted = query.includes("`deleted_at`");
          return Response.json(
            {
              rows: [checkingDeleted ? ["party", null] : ["party", "Customer"]],
              types: checkingDeleted
                ? [
                    { name: "id", type: "VARCHAR" },
                    { name: "deleted_at", type: "VARCHAR" },
                  ]
                : [
                    { name: "id", type: "VARCHAR" },
                    { name: "name", type: "VARCHAR" },
                  ],
              rowsAffected: 1,
            },
            { headers: { "TiDB-Session": session } },
          );
        }
        return Response.json(
          { rows: [], types: [], rowsAffected: 1 },
          { headers: { "TiDB-Session": session } },
        );
      },
    });
    const db = drizzle({ client });
    const [first, second] = await Promise.all([
      createOrder(
        db,
        auth,
        {
          companyId: "company",
          date: "2026-11-01",
          orders: [entry, entry],
        },
        {
          id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b1",
          createdAt: operation.createdAt,
        },
      ),
      createOrder(
        db,
        auth,
        {
          companyId: "company",
          date: "2026-11-01",
          orders: [entry, entry],
        },
        {
          id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b2",
          createdAt: operation.createdAt,
        },
      ),
    ]);
    const numbers = [
      ...first.orders.map((order) => order.orderNo),
      ...second.orders.map((order) => order.orderNo),
    ].sort();
    expect(numbers).toEqual(["ORD-1", "ORD-2", "ORD-3", "ORD-4"]);
    expect(allocated.sort()).toEqual(["ORD-1", "ORD-2", "ORD-3", "ORD-4"]);
  });

  test("saveOrderNumbering refuses used numbers including Recycle bin rows and records history on valid updates", async () => {
    const today = indiaToday();
    const year = financialYearKey(today);
    const refused = database([
      ...start,
      {
        query: /^select .* from `companies`.*for update$/,
        rows: [{ id: "company" }],
      },
      { query: /^select .* from `order_numbering`.*for update$/, rows: [] },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        rows: [{ next_number: 5 }],
      },
      {
        query:
          /^select `order_no`, `date` from `orders` where `orders`\.`company_id` = 'company'$/,
        inspect: (query) => expect(query).not.toContain("deleted_at"),
        rows: [{ order_no: "PO-10", date: today }],
      },
      rollback,
    ]);
    await expect(
      saveOrderNumbering(refused.db, auth, {
        companyId: "company",
        prefix: "PO-",
        suffix: "",
        resetOnFinancialYear: false,
        nextNumber: 10,
      }),
    ).rejects.toMatchObject({ code: "order_number_used", status: 409 });
    refused.done();

    const updated = database([
      ...start,
      {
        query: /^select .* from `companies`.*for update$/,
        rows: [{ id: "company" }],
      },
      { query: /^select .* from `order_numbering`.*for update$/, rows: [] },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        rows: [{ next_number: 5 }],
      },
      {
        query:
          /^select `order_no`, `date` from `orders` where `orders`\.`company_id` = 'company'$/,
        rows: [{ order_no: "PO-10", date: today }],
      },
      {
        query: /^insert into `order_numbering`/,
        inspect: (query) => {
          expect(query).toContain("'PO-'");
          expect(query).toContain("'/A'");
        },
      },
      {
        query: /^insert into `operation_sequences`/,
        inspect: (query) => {
          expect(query).toContain("'ORDER'");
          expect(query).toContain("''");
          expect(query).toContain(`'${year}'`);
          expect(query).toContain(", 11");
          expect(query).not.toMatch(/greatest/i);
        },
      },
      historyInsert,
      commit,
    ]);
    await expect(
      saveOrderNumbering(updated.db, auth, {
        companyId: "company",
        prefix: "PO-",
        suffix: "/A",
        resetOnFinancialYear: false,
        nextNumber: 11,
      }),
    ).resolves.toEqual({
      prefix: "PO-",
      suffix: "/A",
      resetOnFinancialYear: false,
      nextNumber: 11,
      nextOrderNo: "PO-11/A",
    });
    updated.done();
  });

  test("yearly restart on 1 April reads the right financial year counter and advances both counters", async () => {
    const preApril = database([
      {
        query: /^select `next_number` from `operation_sequences`/,
        inspect: (query) => expect(query).toContain("''"),
        rows: [{ next_number: 25 }],
      },
      {
        query: /^select `next_number` from `operation_sequences`/,
        inspect: (query) => expect(query).toContain("'2026-27'"),
        rows: [{ next_number: 9 }],
      },
      {
        query: /^select .* from `order_numbering`/,
        rows: [
          {
            company_id: "company",
            prefix: "ORD",
            suffix: "",
            reset_on_financial_year: 1,
            updated_at: timestamp,
          },
        ],
      },
    ]);
    await expect(
      getOrderNumbering(preApril.db, "company", "2027-03-31"),
    ).resolves.toEqual({
      prefix: "ORD",
      suffix: "",
      resetOnFinancialYear: true,
      nextNumber: 9,
      nextOrderNo: "ORD-9",
    });
    preApril.done();

    const newYear = database([
      ...start,
      ...operationStart,
      {
        query: /^select .* from `companies`.*for update$/,
        rows: [{ id: "company" }],
      },
      { query: /^select .* from `qualities`/, rows: [{ name: "75D" }] },
      {
        query: /^select .* from `parties`.*for update$/,
        rows: [{ id: "party" }],
      },
      {
        query: /^select .* from `order_numbering`.*for update$/,
        rows: [
          {
            company_id: "company",
            prefix: "ORD",
            suffix: "",
            reset_on_financial_year: 1,
            updated_at: timestamp,
          },
        ],
      },
      {
        query: /^select `next_number` from `operation_sequences`.*for update$/,
        inspect: (query) => expect(query).toContain("'2027-28'"),
        rows: [{ next_number: 1 }],
      },
      {
        query: /^insert into `operation_sequences`.*greatest/i,
        inspect: (query) => {
          expect(query).toContain("''");
          expect(query).toContain("'2027-28'");
          expect(query).toContain(", 2");
        },
      },
      {
        query: /^insert into `orders`/,
        inspect: (query) => expect(query).toContain("'ORD-1'"),
      },
      partyRead,
      historyInsert,
      { query: /^update `stock_operations`/ },
      commit,
    ]);
    const created = await createOrder(
      newYear.db,
      auth,
      { companyId: "company", date: "2027-04-01", orders: [entry] },
      {
        id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b9",
        createdAt: operation.createdAt,
      },
    );
    expect(created.orders[0]?.orderNo).toBe("ORD-1");
    newYear.done();
  });

  test("list counts join parties only when searching words", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [{ status: "open", "count(*)": 1 }],
        inspect: (query) => {
          expect(query).toContain("left join `parties`");
          expect(query).toContain("'shree'");
        },
      },
      {
        query: /^select .* from `orders`/,
        inspect: (query) => {
          expect(query).toContain("left join `parties`");
          expect(query).toContain("'shree'");
        },
      },
    ]);
    const result = await listOrders(fixture.db, {
      companyId: "company",
      q: "shree",
    });
    expect(result.summary.totalMatching).toBe(1);
    expect(result.orders).toEqual([]);
    fixture.done();
  });

  test("list counts all statuses while applying status to rows", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          { status: "open", "count(*)": 2 },
          { status: "completed", "count(*)": 1 },
        ],
        inspect: (query) => {
          expect(query).not.toContain("`orders`.`status` = 'open'");
          expect(query).not.toContain("left join `parties`");
        },
      },
      {
        query: /^select .* from `orders`/,
        inspect: (query) => {
          expect(query).toContain("`orders`.`status` = 'open'");
          expect(query).toContain("left join `parties`");
        },
      },
    ]);
    const result = await listOrders(fixture.db, {
      companyId: "company",
      status: "open",
    });
    expect(result.summary).toEqual({
      openCount: 2,
      completedCount: 1,
      cancelledCount: 0,
      totalMatching: 2,
    });
    expect(result.orders).toEqual([]);
    fixture.done();
  });
});

describe("order date range", () => {
  const range = { first: "2026-04-01", last: "2026-04-30" };
  const bounded = (query: string) => {
    expect(query).toContain("`orders`.`date` >= '2026-04-01'");
    expect(query).toContain("`orders`.`date` <= '2026-04-30'");
  };
  const step: Step = { query: /^select .* from `orders`/, inspect: bounded };

  test("bounds the counts, the rows and the cursor pages", async () => {
    const fixture = database([step, step, step, step]);
    await listOrders(fixture.db, { companyId: "company", ...range });
    await listOrders(fixture.db, {
      companyId: "company",
      ...range,
      beforeDate: "2026-04-15",
      beforeId: "order",
    });
    fixture.done();
  });

  test("bounds the picker read and leaves an open end alone", async () => {
    const fixture = database([
      step,
      {
        query: /^select .* from `orders`/,
        inspect: (query) => {
          expect(query).toContain("`orders`.`date` >= '2026-04-01'");
          expect(query).not.toContain("`orders`.`date` <=");
        },
      },
    ]);
    await listOrderOptions(fixture.db, { companyId: "company", ...range });
    await listOrderOptions(fixture.db, {
      companyId: "company",
      first: range.first,
    });
    fixture.done();
  });
});

describe("order reads and transitions", () => {
  test("lists slim picker options with one company-scoped read", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          {
            ...orderRow("found", 1),
            name: "Customer",
            color_id: "color-1",
            color_name: "Maroon",
          },
          {
            ...orderRow("missing", 2),
            name: null,
            color_id: null,
            color_name: null,
          },
        ],
        inspect: (query) => {
          expect(query).toContain("company_id");
          expect(query).toContain("'company'");
          expect(query).toContain("left join `colors`");
          expect(query).not.toContain("order_lines");
        },
      },
    ]);
    const result = await listOrderOptions(fixture.db, {
      companyId: "company",
      q: "customer",
    });
    expect(result).toEqual({
      orders: [
        {
          id: "found",
          orderNo: "ORD-1",
          partyId: "party",
          partyName: "Customer",
          denier: "75D",
          colorId: "color-1",
          colorName: "Maroon",
        },
        {
          id: "missing",
          orderNo: "ORD-2",
          partyId: "party",
          partyName: "Unknown party",
          denier: "75D",
          colorId: null,
          colorName: null,
        },
      ],
      nextCursor: null,
      prevCursor: null,
    });
    fixture.done();
  });

  test("options keep search, page size and cursor fields", async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      ...orderRow(`order-${String(index).padStart(2, "0")}`, index + 1),
      name: "Customer",
      color_id: null,
      color_name: null,
    }));
    const firstFixture = database([
      {
        query: /^select .* from `orders`/,
        rows,
        inspect: (query) => {
          expect(query).toContain("customer");
          expect(query).toMatch(/limit 51$/);
        },
      },
    ]);
    const first = await listOrderOptions(firstFixture.db, {
      companyId: "company",
      q: "customer",
      sort: "party",
      direction: "asc",
    });
    expect(first.orders).toHaveLength(50);
    expect(first.nextCursor).toEqual({
      date: "2026-11-01",
      id: "order-49",
      value: "customer",
    });
    expect(first.prevCursor).toBeNull();
    firstFixture.done();

    const nextFixture = database([
      {
        query: /^select .* from `orders`/,
        rows: rows.slice(50),
        inspect: (query) => {
          expect(query).toContain("'order-49'");
          expect(query).toContain("'2026-11-01'");
        },
      },
    ]);
    const next = await listOrderOptions(nextFixture.db, {
      companyId: "company",
      q: "customer",
      sort: "party",
      direction: "asc",
      beforeDate: "2026-11-01",
      beforeId: "order-49",
      beforeValue: "customer",
    });
    expect(next.orders.map((order) => order.id)).toEqual(["order-50"]);
    expect(next.nextCursor).toBeNull();
    expect(next.prevCursor).toEqual({
      date: "2026-11-01",
      id: "order-50",
      value: "customer",
      edge: "prev",
    });
    nextFixture.done();
  });

  test.each([50, 51])(
    "paginates %i rows at the fiftieth order without extra hydration reads",
    async (count) => {
      const rows = Array.from({ length: count }, (_, index) =>
        orderRow(`order-${String(index).padStart(2, "0")}`, index + 1),
      );
      const fixture = database([
        {
          query: /^select .* from `orders`/,
          rows: [{ status: "open", "count(*)": count }],
        },
        {
          query: /^select .* from `orders`/,
          rows,
          inspect: (query) => expect(query).toMatch(/limit 51$/),
        },
      ]);
      const result = await listOrders(fixture.db, { companyId: "company" });
      expect(result.orders).toHaveLength(50);
      expect(result.nextCursor).toEqual(
        count === 51 ? { date: "2026-11-01", id: "order-49" } : null,
      );
      fixture.done();
    },
  );

  test("duplicate check includes open orders only and excludes the requested order", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          {
            id: "open-1",
            order_no: "ORD-1",
            date: "2026-11-01",
            denier: "75D",
            color_id: null,
            name: null,
            status: "open",
          },
          {
            id: "excluded",
            order_no: "ORD-3",
            date: "2026-11-01",
            denier: "75D",
            color_id: null,
            name: null,
            status: "open",
          },
        ],
        inspect: (query) =>
          expect(query).toContain("`orders`.`status` = 'open'"),
      },
    ]);
    const result = await checkDuplicateOrders(fixture.db, {
      companyId: "company",
      partyId: "party",
      date: "2026-11-01",
      exclude: "excluded",
    });
    expect(result).toEqual([
      {
        orderId: "open-1",
        orderNo: "ORD-1",
        date: "2026-11-01",
        denier: "75D",
        colorId: null,
        colorName: null,
        status: "open",
      },
    ]);
    fixture.done();
  });

  test("paginates backward through a party sort", async () => {
    const prevFixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [{ status: "open", "count(*)": 3 }],
      },
      {
        query: /^select .* from `orders`/,
        rows: [
          { ...orderRow("ord-b", 2), name: "Beta" },
          { ...orderRow("ord-a", 1), name: "Alpha" },
        ],
        inspect: (query) => {
          expect(query).toContain(
            "lower(coalesce(`parties`.`name`, 'Unknown party')) < 'gamma'",
          );
          expect(query).toContain(
            "order by lower(coalesce(`parties`.`name`, 'Unknown party')) desc",
          );
        },
      },
    ]);
    const prevPage = await listOrders(prevFixture.db, {
      companyId: "company",
      sort: "party",
      direction: "asc",
      beforeDate: "2026-11-01",
      beforeId: "ord-c",
      beforeValue: "gamma",
      edge: "prev",
    });
    expect(prevPage.orders.map((item) => item.id)).toEqual(["ord-a", "ord-b"]);
    expect(prevPage.prevCursor).toBeNull();
    expect(prevPage.nextCursor).toEqual({
      date: "2026-11-01",
      id: "ord-b",
      value: "beta",
    });
    prevFixture.done();
  });

  test("status no-op is rejected without writes, and changing status clears finishedBy", async () => {
    const noOp = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [orderRow("order", 1, "open")],
      },
      rollback,
    ]);
    await expect(
      changeOrderStatus(noOp.db, auth, "company", "order", {
        status: "open",
        reason: null,
        revision: 1,
      }),
    ).rejects.toMatchObject({ code: "invalid_order_transition", status: 409 });
    noOp.done();

    const changed = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [orderRow("order", 1, "completed", { finished_by: "ch-1" })],
      },
      {
        query: /^update `orders`/,
        inspect: (query) => {
          expect(query).toContain("`status` = 'open'");
          expect(query).toContain("`finished_by` = null");
          expect(query).toContain("`status_reason` = null");
        },
      },
      ...recalcEmptySteps,
      {
        query: /^select .* from `orders`/,
        rows: [
          orderRow("order", 1, "open", { revision: 2, finished_by: null }),
        ],
      },
      partyRead,
      historyInsert,
      commit,
    ]);
    const result = await changeOrderStatus(
      changed.db,
      auth,
      "company",
      "order",
      {
        status: "open",
        reason: null,
        revision: 1,
      },
    );
    expect(result.order.status).toBe("open");
    expect(result.order.finishedBy).toBeNull();
    changed.done();
  });

  test("deleting an order increments its revision", async () => {
    const fixture = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [orderRow("order", 1)],
      },
      {
        query: /^update `orders`/,
        inspect: (query) => {
          expect(query).toMatch(/`deleted_at` = '[^']+'/);
          expect(query).toContain("`revision` = 2");
        },
      },
      historyInsert,
      commit,
    ]);
    await deleteOrder(fixture.db, auth, "company", "order", 1);
    fixture.done();
  });

  test("editing an order keeps an unchanged binned party and color and rejects switching to another binned one", async () => {
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const current = orderRow("order", 1, "open", { color_id: "color" });
    const kept = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [current],
      },
      partyRead,
      {
        query: /^select `id`, `name` from `colors`/,
        rows: [{ id: "color", name: "Blue" }],
      },
      {
        query: /^select `id`, `deleted_at` from `parties`.*for update$/,
        rows: [{ id: "party", deleted_at: recent }],
      },
      {
        query: /^select `id`, `deleted_at` from `colors`/,
        rows: [{ id: "color", deleted_at: recent }],
      },
      { query: /^update `orders`/ },
      ...recalcEmptySteps,
      {
        query: /^select .* from `orders`/,
        rows: [{ ...current, revision: 2 }],
      },
      partyRead,
      {
        query: /^select `id`, `name` from `colors`/,
        rows: [{ id: "color", name: "Blue" }],
      },
      commit,
    ]);
    const result = await updateOrder(kept.db, auth, "company", "order", {
      date: "2026-11-01",
      ...entry,
      colorId: "color",
      revision: 1,
    });
    expect(result.order).toMatchObject({
      partyId: "party",
      colorId: "color",
      colorName: "Blue",
      revision: 2,
    });
    kept.done();

    const changedParty = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [current],
      },
      partyRead,
      {
        query: /^select `id`, `name` from `colors`/,
        rows: [{ id: "color", name: "Blue" }],
      },
      {
        query: /^select `id`, `deleted_at` from `parties`.*for update$/,
        rows: [{ id: "deleted-party", deleted_at: recent }],
      },
      rollback,
    ]);
    await expect(
      updateOrder(changedParty.db, auth, "company", "order", {
        date: "2026-11-01",
        ...entry,
        partyId: "deleted-party",
        colorId: "color",
        revision: 1,
      }),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "partyId",
    });
    changedParty.done();

    const changedColor = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [current],
      },
      partyRead,
      {
        query: /^select `id`, `name` from `colors`/,
        rows: [{ id: "color", name: "Blue" }],
      },
      {
        query: /^select `id`, `deleted_at` from `parties`.*for update$/,
        rows: [{ id: "party", deleted_at: null }],
      },
      {
        query: /^select `id`, `deleted_at` from `colors`/,
        rows: [{ id: "other-color", deleted_at: recent }],
      },
      rollback,
    ]);
    await expect(
      updateOrder(changedColor.db, auth, "company", "order", {
        date: "2026-11-01",
        ...entry,
        colorId: "other-color",
        revision: 1,
      }),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "colorId",
    });
    changedColor.done();
  });

  test("order detail links job_work and delivery challans once each and reads stored progress", async () => {
    const jwTimestamp = "2026-12-20T09:00:00.000Z";
    const jw = jobWorkRecordSchema.parse({
      companyId: "company",
      date: "2026-12-18",
      jobWorkerId: "worker-1",
      jobWorkerName: "Surat Dye Works",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      remarks: "",
      makeChallan: true,
      tareItems: [],
      typeId: "jw1",
      typeName: "Job Work Challan",
      lots: [
        {
          key: "lot-k1",
          id: "lot-1",
          lotNo: "101",
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          allocations: [
            {
              orderId: "order",
              orderNo: "ORD-1",
              partyName: "Party",
              cones: 60,
            },
          ],
          redyeOf: [],
          isRedye: false,
          sentCones: 60,
          sentKg: 60,
          boxes: [
            {
              key: "b1",
              boxNo: "1",
              cones: "30",
              grossKg: "32",
              packingTareKg: "2",
              skipTareIds: [],
              packType: "box",
            },
          ],
        },
      ],
      id: "jw-1",
      revision: 1,
      updatedAt: jwTimestamp,
      challanNo: "JW1-1",
      financialYear: "FY 2026-27",
      reason: "",
      totalLots: 1,
      totalBoxes: 1,
      totalCones: 30,
      totalGrossKg: 32,
      totalLessKg: 2,
      totalNetKg: 30,
    });
    const challan = challanRecordSchema.parse({
      companyId: "company",
      challanType: "delivery",
      typeId: "dc1",
      typeName: "Delivery Challan",
      date: "2026-12-20",
      partyId: "party",
      partyName: "Party",
      deliveryLocationId: null,
      deliveryLocationLabel: "",
      tareItems: [],
      remarks: "",
      rows: [
        {
          key: "r1",
          boxNo: "1",
          lotNo: "101",
          denier: "150/48",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "30",
          grossKg: "31",
          packingTareKg: "1",
          skipTareIds: [],
          packType: "box",
          orderId: "order",
          lotId: "lot-1",
        },
      ],
      id: "ch-1",
      revision: 1,
      updatedAt: jwTimestamp,
      challanNo: "DC1-1",
      financialYear: "FY 2026-27",
      reason: "",
      finishOrderIds: [],
      totalRows: 1,
      totalBags: 1,
      totalCones: 30,
      totalGrossKg: 31,
      totalLessKg: 1,
      totalNetKg: 30,
    });
    const db = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          orderRow("order", 1, "open", {
            denier: "150/48",
            target_kg: 100,
            target_cones: 100,
            sent_cones: 60,
            sent_kg: 60,
            to_send_cones: 40,
            to_send_kg: 40,
            good_cones: 60,
            good_kg: 59,
            delivered_cones: 30,
            delivered_kg: 30,
            ready_cones: 30,
            ready_kg: 29,
            has_return: 1,
            name: "Party",
          }),
        ],
      },
      {
        query:
          /^select .* from `job_work_lot_orders` inner join `job_work_lots`/,
        rows: [{ record_id: "jw-1" }, { record_id: "jw-1" }],
      },
      {
        query: /^select .* from `delivery_lines`/,
        rows: [{ record_id: "ch-1" }, { record_id: "ch-1" }],
      },
      {
        query: /^select .* from `operation_records`/,
        rows: [
          { id: "jw-1", kind: "job_work", data: JSON.stringify(jw) },
          { id: "ch-1", kind: "challan", data: JSON.stringify(challan) },
        ],
      },
    ]);
    const result = await getOrder(db.db, "order", "company");
    expect(result.linkedRecords?.map((item) => [item.kind, item.id])).toEqual([
      ["challan", "ch-1"],
      ["job_work", "jw-1"],
    ]);
    expect(result.order.progress).toMatchObject({
      orderedKg: 100,
      orderedCones: 100,
      sentKg: 60,
      sentCones: 60,
      goodKg: 59,
      goodCones: 60,
      deliveredKg: 30,
      deliveredCones: 30,
    });
    db.done();
  });
});
