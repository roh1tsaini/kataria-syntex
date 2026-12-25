import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { fixtureAuth, writeAuthority } from "../db/auth-fixture";
import {
  changeOrderStatus,
  createOrder,
  deleteOrder,
  updateOrder,
} from "./orders-actions";
import { checkDuplicateOrders, listOrderOptions, listOrders } from "./orders";

type Row = Record<string, string | number | null>;
type Step = { query: RegExp; rows?: Row[]; inspect?: (query: string) => void };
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
      const query = body.query;
      const step = steps[cursor++];
      if (!step) throw new Error(`Unexpected query: ${query}`);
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
      const fields = parts.map(
        (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
      );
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
const input = {
  companyId: "company",
  date: "2026-11-01",
  dueDate: null,
  partyId: "party",
  deliveryLocationId: null,
  notes: null,
  lines: [
    {
      denier: "75D",
      colorId: null,
      jobWorkerId: null,
      targetKg: null,
      targetCones: null,
      notes: null,
    },
  ],
};
const operation = {
  id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4",
  createdAt: new Date().toISOString(),
};
const operationStart: Step[] = [
  { query: /^select .* from `stock_operations`.*for update$/ },
  { query: /^insert into `stock_operations`/ },
];
const orderLock: Step = {
  query: /^select .* from `orders`.*for update$/,
  rows: [{ id: "order", revision: 2 }],
};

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
      createOrder(fixture.db, auth, input, operation),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "lines",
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
          ...input,
          lines: [{ ...input.lines[0], jobWorkerId: "missing-worker" }],
        },
        operation,
      ),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "lines",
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
        { ...input, deliveryLocationId: "foreign" },
        operation,
      ),
    ).rejects.toMatchObject({
      code: "invalid_request",
      status: 400,
      field: "deliveryLocationId",
    });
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
        ...input,
        revision: 2,
      }),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    update.done();
    const status = database([...start, wrongLock, rollback]);
    await expect(
      changeOrderStatus(status.db, auth, "firm-b", "order", {
        target: "order",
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
        ...input,
        revision: 1,
      }),
    ).rejects.toMatchObject({ code: "order_revision_conflict", status: 409 });
    update.done();
    const status = database([...start, orderLock, rollback]);
    await expect(
      changeOrderStatus(status.db, auth, "company", "order", {
        target: "order",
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
      inProgressCount: 0,
      completedCount: 1,
      cancelledCount: 0,
      totalMatching: 2,
    });
    expect(result.orders).toEqual([]);
    fixture.done();
  });
});

const timestamp = "2026-11-01T00:00:00.000Z";
function orderRow(id: string, number: number, status = "open"): Row {
  return {
    id,
    number,
    status,
    company_id: "company",
    party_id: "party",
    date: "2026-11-01",
    revision: 1,
    created_by: "user",
    created_at: timestamp,
    updated_at: timestamp,
  };
}
function lineRow(
  id: string,
  orderId: string,
  position: number,
  status: string,
): Row {
  return {
    id,
    order_id: orderId,
    position,
    status,
    denier: "75D",
    created_at: timestamp,
    updated_at: timestamp,
  };
}
const partyRead: Step = {
  query: /^select .* from `parties`/,
  rows: [{ id: "party", name: "Customer" }],
};

describe("order reads and transitions", () => {
  test("lists slim picker options with one company-scoped read", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          {
            ...orderRow("found", 1),
            name: "Customer",
            denier: "75D",
            color_id: "color-1",
          },
          { ...orderRow("missing", 2), name: null, denier: null },
        ],
        inspect: (query) => {
          expect(query).toContain("company_id");
          expect(query).toContain("'company'");
          expect(query).toContain("left join `order_lines`");
          expect(query).toContain("position` = 0");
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
          number: 1,
          partyId: "party",
          partyName: "Customer",
          firstLine: { denier: "75D", colorId: "color-1" },
        },
        {
          id: "missing",
          number: 2,
          partyId: "party",
          partyName: "Unknown party",
          firstLine: null,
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
      denier: "75D",
      color_id: null,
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
    "paginates %i rows at the fiftieth order",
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
        { query: /^select .* from `order_lines`/ },
        { query: /^select .* from `operation_records`/ },
      ]);
      const result = await listOrders(fixture.db, { companyId: "company" });
      expect(result.orders).toHaveLength(50);
      expect(result.nextCursor).toEqual(
        count === 51 ? { date: "2026-11-01", id: "order-49" } : null,
      );
      fixture.done();
    },
  );

  test("joined colors and missing lookups preserve order details", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [{ status: "open", "count(*)": 2 }],
      },
      {
        query: /^select .* from `orders`/,
        rows: [
          { ...orderRow("found", 1), name: "Customer" },
          orderRow("missing", 2),
        ],
        inspect: (q) => expect(q).toContain("left join `parties`"),
      },
      {
        query: /^select .* from `order_lines`/,
        rows: [
          {
            ...lineRow("colored", "found", 0, "open"),
            color_id: "color",
            joined_color_id: "color",
            joined_color_name: "Blue",
          },
          {
            ...lineRow("missing-color", "missing", 0, "open"),
            color_id: "gone",
          },
        ],
        inspect: (q) => {
          expect(q).toContain("left join `colors`");
          expect(q).not.toContain("`recipe`");
        },
      },
      { query: /^select .* from `operation_records`/ },
    ]);
    const result = await listOrders(fixture.db, { companyId: "company" });
    expect(result.orders[0]).toMatchObject({
      partyName: "Customer",
      lines: [
        {
          colorName: "Blue",
        },
      ],
    });
    expect(result.orders[1]).toMatchObject({
      partyName: "Unknown party",
      lines: [
        {
          colorId: "gone",
          colorName: null,
        },
      ],
    });
    fixture.done();
  });

  test("duplicate check includes active lines only and excludes the requested order", async () => {
    const fixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [
          orderRow("mixed", 1, "in_progress"),
          orderRow("undyed", 2),
          orderRow("excluded", 3),
        ],
      },
      {
        query: /^select .* from `order_lines`/,
        rows: [
          lineRow("active", "mixed", 0, "in_progress"),
          lineRow("done", "mixed", 1, "completed"),
          lineRow("blank", "undyed", 0, "open"),
        ],
        inspect: (query) => expect(query).not.toContain("'excluded'"),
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
        orderId: "mixed",
        orderNumber: 1,
        date: "2026-11-01",
        denier: "75D",
        colorId: null,
        colorName: null,
        status: "in_progress",
      },
      {
        orderId: "undyed",
        orderNumber: 2,
        date: "2026-11-01",
        denier: "75D",
        colorId: null,
        colorName: null,
        status: "open",
      },
    ]);
    fixture.done();
  });

  test("cancelling a partially completed order requires a scope", async () => {
    const lines = [
      lineRow("done", "order", 0, "completed"),
      lineRow("open", "order", 1, "open"),
    ];
    const fixture = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [orderRow("order", 1, "in_progress")],
      },
      { query: /^select .* from `order_lines`/, rows: lines },
      rollback,
    ]);
    await expect(
      changeOrderStatus(fixture.db, auth, "company", "order", {
        target: "order",
        status: "cancelled",
        reason: null,
        revision: 1,
      }),
    ).rejects.toMatchObject({ code: "invalid_order_transition", status: 409 });
    fixture.done();
  });

  test("sorts by due date with nulls last and paginates forward and backward cursors", async () => {
    const dueFixture = database([
      {
        query: /^select .* from `orders`/,
        rows: [{ status: "open", "count(*)": 2 }],
      },
      {
        query: /^select .* from `orders`/,
        rows: Array.from({ length: 51 }, (_, index) => ({
          ...orderRow(`due-${index}`, index + 1),
          due_date: index === 50 ? null : "2026-11-30",
        })),
        inspect: (query) => {
          expect(query).toContain("(`orders`.`due_date` is null) asc");
          expect(query).toContain("`orders`.`due_date` asc");
          expect(query).toContain("`orders`.`due_date` > '2026-11-10'");
        },
      },
      { query: /^select .* from `order_lines`/ },
      { query: /^select .* from `operation_records`/ },
    ]);
    const duePage = await listOrders(dueFixture.db, {
      companyId: "company",
      sort: "due",
      direction: "asc",
      beforeDate: "2026-11-01",
      beforeId: "order-0",
      beforeValue: "2026-11-10",
    });
    expect(duePage.nextCursor).toEqual({
      date: "2026-11-01",
      id: "due-49",
      value: "2026-11-30",
    });
    expect(duePage.prevCursor).toEqual({
      date: "2026-11-01",
      id: "due-0",
      value: "2026-11-30",
      edge: "prev",
    });
    dueFixture.done();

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
      { query: /^select .* from `order_lines`/ },
      { query: /^select .* from `operation_records`/ },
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
});

test("a line status no-op is rejected without writes", async () => {
  const lines = [lineRow("line", "order", 0, "open")];
  const fixture = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [orderRow("order", 1)],
    },
    { query: /^select .* from `order_lines`/, rows: lines },
    rollback,
  ]);
  await expect(
    changeOrderStatus(fixture.db, auth, "company", "order", {
      target: "line",
      lineId: "line",
      status: "open",
      reason: null,
      revision: 1,
    }),
  ).rejects.toMatchObject({ code: "invalid_order_transition", status: 409 });
  fixture.done();
});

test("cancelling a completed line directly is rejected without writes", async () => {
  const lines = [lineRow("line", "order", 0, "completed")];
  const fixture = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [orderRow("order", 1, "completed")],
    },
    { query: /^select .* from `order_lines`/, rows: lines },
    rollback,
  ]);
  await expect(
    changeOrderStatus(fixture.db, auth, "company", "order", {
      target: "line",
      lineId: "line",
      status: "cancelled",
      reason: "reason",
      revision: 1,
    }),
  ).rejects.toMatchObject({ code: "invalid_order_transition", status: 409 });
  fixture.done();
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
    { query: /^COMMIT$/ },
  ]);
  await deleteOrder(fixture.db, auth, "company", "order", 1);
  fixture.done();
});

test("create allocates a number and replays or conflicts on the operation", async () => {
  let requestHash = "";
  const createdLines = [
    lineRow("first", "", 0, "open"),
    lineRow("second", "", 1, "open"),
  ];
  const createInput = {
    ...input,
    lines: [input.lines[0], { ...input.lines[0], notes: "second" }],
  };
  const fixture = database([
    ...start,
    { query: /^select .* from `stock_operations`.*for update$/ },
    {
      query: /^insert into `stock_operations`/,
      inspect: (q) => {
        requestHash = q.match(/[a-f0-9]{64}/)?.[0] ?? "";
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
    { query: /^select .* from `order_sequences`.*for update$/ },
    {
      query: /^insert into `order_sequences`/,
      inspect: (q) => expect(q).toMatch(/'company', 2/),
    },
    {
      query: /^insert into `orders`/,
      inspect: (q) => {
        expect(q).toMatch(/'company', 1/);
        const id = q.match(/[0-9a-f]{8}-[0-9a-f-]{27,}/)?.[0] ?? "";
        expect(id).not.toBe("");
        for (const line of createdLines) line.order_id = id;
      },
    },
    {
      query: /^insert into `order_lines`/,
      inspect: (q) => {
        expect(q).toMatch(/, 0, '75D'/);
        expect(q).toMatch(/, 1, '75D'/);
        expect(q).toContain("'second'");
      },
    },
    {
      query: /^select .* from `order_lines`/,
      rows: createdLines,
    },
    partyRead,
    { query: /^update `stock_operations`/ },
    { query: /^COMMIT$/ },
  ]);
  const saved = await createOrder(fixture.db, auth, createInput, operation);
  expect(saved.order.number).toBe(1);
  expect(saved.order.lines.map((line) => line.position)).toEqual([0, 1]);
  fixture.done();
  expect(requestHash).toHaveLength(64);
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
    { query: /^COMMIT$/ },
  ]);
  expect(await createOrder(replay.db, auth, createInput, operation)).toEqual(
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
      { ...createInput, notes: "changed" },
      operation,
    ),
  ).rejects.toMatchObject({ code: "operation_conflict", status: 409 });
  conflict.done();
});

test("update retains closed line status and accepts a renamed denier", async () => {
  const old = {
    ...lineRow("line", "order", 0, "completed"),
    status_reason: "done",
    status_changed_at: timestamp,
  };
  const fixture = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [orderRow("order", 1, "completed")],
    },
    { query: /^select .* from `order_lines`/, rows: [old] },
    {
      query: /^select .* from `qualities`/,
      rows: [{ name: "100D" }],
      inspect: (q) => {
        expect(q).toContain("lower(trim(");
        expect(q).toContain("'100d'");
      },
    },
    {
      query: /^select .* from `parties`.*for update$/,
      rows: [{ id: "party" }],
    },
    {
      query: /^update `orders`/,
      inspect: (q) => expect(q).toContain("'in_progress'"),
    },
    {
      query: /^insert into `order_lines`/,
      inspect: (q) => {
        expect(q).toContain("'open'");
        expect(q).toContain("'100D'");
        expect(q).not.toContain("'completed'");
        expect(q).not.toContain("'done'");
        expect(q).not.toContain(timestamp);
      },
    },
    {
      query: /^select .* from `orders`/,
      rows: [{ ...orderRow("order", 1, "in_progress"), revision: 2 }],
    },
    {
      query: /^select .* from `order_lines`/,
      rows: [old, { ...lineRow("new", "order", 1, "open"), denier: "100D" }],
    },
    partyRead,
    { query: /^COMMIT$/ },
  ]);
  const result = await updateOrder(fixture.db, auth, "company", "order", {
    ...input,
    revision: 1,
    lines: [
      { ...input.lines[0], id: "line" },
      { ...input.lines[0], denier: "100D" },
    ],
  });
  expect(result.order.status).toBe("in_progress");
  expect(result.order.lines.map((line) => line.status)).toEqual([
    "completed",
    "open",
  ]);
  fixture.done();
});

test("update writes only changed, added and removed lines", async () => {
  const unchanged = lineRow("a", "order", 0, "open");
  const changed = lineRow("b", "order", 1, "open");
  const removed = lineRow("c", "order", 2, "open");
  const fixture = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [orderRow("order", 1)],
    },
    {
      query: /^select .* from `order_lines`/,
      rows: [unchanged, changed, removed],
    },
    {
      query: /^select .* from `qualities`/,
      rows: [{ name: "100D" }],
      inspect: (q) => expect(q).toContain("'100d'"),
    },
    {
      query: /^select .* from `parties`.*for update$/,
      rows: [{ id: "party" }],
    },
    {
      query: /^update `orders`/,
      inspect: (q) => expect(q).toContain("'open'"),
    },
    {
      query: /^delete from `order_lines`/,
      inspect: (q) => {
        expect(q).toContain("'c'");
        expect(q).not.toContain("'a'");
        expect(q).not.toContain("'b'");
      },
    },
    {
      query: /^insert into `order_lines`/,
      inspect: (q) => {
        expect(q).toContain("'open'");
        expect(q).not.toContain("'a'");
        expect(q).not.toContain("'b'");
        expect(q).not.toContain("'c'");
        expect(q).not.toContain("'100D'");
      },
    },
    {
      query: /^update `order_lines`/,
      inspect: (q) => {
        expect(q).toContain("'100D'");
        expect(q).toContain("`id` = 'b'");
        expect(q).not.toContain("'a'");
        expect(q).not.toContain("'c'");
        expect(q).not.toContain(timestamp);
      },
    },
    {
      query: /^select .* from `orders`/,
      rows: [{ ...orderRow("order", 1), revision: 2 }],
    },
    {
      query: /^select .* from `order_lines`/,
      rows: [
        unchanged,
        { ...changed, denier: "100D" },
        { ...lineRow("new", "order", 2, "open") },
      ],
    },
    partyRead,
    { query: /^COMMIT$/ },
  ]);
  const result = await updateOrder(fixture.db, auth, "company", "order", {
    ...input,
    revision: 1,
    lines: [
      { ...input.lines[0], id: "a" },
      { ...input.lines[0], id: "b", denier: "100D" },
      { ...input.lines[0] },
    ],
  });
  expect(result.order.lines.map((line) => line.denier)).toEqual([
    "75D",
    "100D",
    "75D",
  ]);
  fixture.done();
});

test("order status transitions handle remaining, all and reopening", async () => {
  for (const scenario of [
    {
      status: "cancelled" as const,
      scope: "remaining" as const,
      expected: "completed" as const,
      changed: ["open"],
      homogeneous: false,
    },
    {
      status: "cancelled" as const,
      scope: "all" as const,
      expected: "cancelled" as const,
      changed: ["done", "open"],
      homogeneous: false,
    },
    {
      status: "open" as const,
      scope: undefined,
      expected: "open" as const,
      changed: ["done"],
      homogeneous: false,
    },
    {
      status: "completed" as const,
      scope: undefined,
      expected: "completed" as const,
      changed: ["done", "open"],
      homogeneous: true,
    },
  ]) {
    const lines = [
      lineRow("done", "order", 0, scenario.homogeneous ? "open" : "completed"),
      lineRow("open", "order", 1, "open"),
    ];
    const fixture = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [orderRow("order", 1, "in_progress")],
      },
      { query: /^select .* from `order_lines`/, rows: lines },
      {
        query: /^update `orders`/,
        inspect: (q) => expect(q).toContain(`'${scenario.expected}'`),
      },
      {
        query: /^update `order_lines`/,
        inspect: (q) => {
          for (const id of scenario.changed) expect(q).toContain(`'${id}'`);
          expect(q).toContain("`order_id`");
          expect(q).toContain(
            scenario.status === "open" ? "`status_reason` = null" : "'reason'",
          );
        },
      },
      {
        query: /^select .* from `orders`/,
        rows: [orderRow("order", 1, scenario.expected)],
      },
      {
        query: /^select .* from `order_lines`/,
        rows: lines.map((line) =>
          scenario.changed.includes(String(line.id))
            ? { ...line, status: scenario.status }
            : line,
        ),
      },
      partyRead,
      { query: /^COMMIT$/ },
    ]);
    const result = await changeOrderStatus(
      fixture.db,
      auth,
      "company",
      "order",
      {
        target: "order",
        status: scenario.status,
        reason: scenario.status === "open" ? null : "reason",
        revision: 1,
        ...(scenario.scope ? { cancelScope: scenario.scope } : {}),
      },
    );
    expect(result.order.status).toBe(scenario.expected);
    fixture.done();
  }
});

test("a line change keeps the order status timestamp unless the order status moves", async () => {
  const openedAt = "2020-01-01T00:00:00.000Z";
  const assigned = (query: string) =>
    /`status_changed_at` = '([^']+)'/.exec(query)?.[1];
  const lockedRow = (status: string): Row => ({
    ...orderRow("order", 1, status),
    status_changed_at: openedAt,
  });

  // Another in-progress line holds the order in progress, so the order status
  // did not change and its timestamp must stay.
  const mixed = [
    lineRow("done", "order", 0, "completed"),
    lineRow("moving", "order", 1, "in_progress"),
    lineRow("open", "order", 2, "open"),
  ];
  const sameStatus = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [lockedRow("in_progress")],
    },
    { query: /^select .* from `order_lines`/, rows: mixed },
    {
      query: /^update `orders`/,
      inspect: (query) => expect(assigned(query)).toBe(openedAt),
    },
    { query: /^update `order_lines`/ },
    { query: /^select .* from `orders`/, rows: [lockedRow("in_progress")] },
    {
      query: /^select .* from `order_lines`/,
      rows: mixed.map((line) =>
        line.id === "open" ? { ...line, status: "completed" } : line,
      ),
    },
    partyRead,
    { query: /^COMMIT$/ },
  ]);
  const kept = await changeOrderStatus(
    sameStatus.db,
    auth,
    "company",
    "order",
    {
      target: "line",
      lineId: "open",
      status: "completed",
      reason: null,
      revision: 1,
    },
  );
  expect(kept.order.status).toBe("in_progress");
  sameStatus.done();

  // Completing the last open line moves the order itself, so its timestamp moves.
  const openOnly = [lineRow("open", "order", 0, "open")];
  const moved = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [lockedRow("in_progress")],
    },
    { query: /^select .* from `order_lines`/, rows: openOnly },
    {
      query: /^update `orders`/,
      inspect: (query) => {
        const changedAt = assigned(query);
        expect(changedAt).toBeDefined();
        expect(changedAt).not.toBe(openedAt);
      },
    },
    { query: /^update `order_lines`/ },
    {
      query: /^select .* from `orders`/,
      rows: [
        { ...orderRow("order", 1, "completed"), status_changed_at: timestamp },
      ],
    },
    {
      query: /^select .* from `order_lines`/,
      rows: [{ ...openOnly[0], status: "completed" }],
    },
    partyRead,
    { query: /^COMMIT$/ },
  ]);
  const changed = await changeOrderStatus(moved.db, auth, "company", "order", {
    target: "line",
    lineId: "open",
    status: "completed",
    reason: null,
    revision: 1,
  });
  expect(changed.order.status).toBe("completed");
  moved.done();
});

test("an edit may drop an open line but never a completed or cancelled one", async () => {
  const closed = [
    { ...lineRow("done", "order", 0, "completed"), status_reason: "done" },
    lineRow("cancelled", "order", 1, "cancelled"),
    lineRow("open", "order", 2, "open"),
  ];
  const editedLine = input.lines[0];

  // Dropping a closed line would move the order back to open with no status
  // change, so the edit is refused before any write.
  for (const dropped of ["done", "cancelled"]) {
    const fixture = database([
      ...start,
      {
        query: /^select .* from `orders`.*for update$/,
        rows: [orderRow("order", 1, "completed")],
      },
      { query: /^select .* from `order_lines`/, rows: closed },
      rollback,
    ]);
    await expect(
      updateOrder(fixture.db, auth, "company", "order", {
        ...input,
        revision: 1,
        lines: closed
          .filter((line) => line.id !== dropped)
          .map((line) => ({ ...editedLine, id: String(line.id) })),
      }),
    ).rejects.toMatchObject({ code: "invalid_order_transition", status: 409 });
    fixture.done();
  }

  // An open line is still removable, and the kept closed lines keep their status.
  const kept = closed.filter((line) => line.id !== "open");
  const fixture = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [orderRow("order", 1, "completed")],
    },
    { query: /^select .* from `order_lines`/, rows: closed },
    {
      query: /^select .* from `parties`.*for update$/,
      rows: [{ id: "party" }],
    },
    {
      query: /^update `orders`/,
      inspect: (query) => expect(query).toContain("'completed'"),
    },
    {
      query: /^delete from `order_lines`/,
      inspect: (query) => {
        expect(query).toContain("'open'");
        expect(query).not.toContain("'done'");
        expect(query).not.toContain("'cancelled'");
      },
    },
    {
      query: /^select .* from `orders`/,
      rows: [orderRow("order", 1, "completed")],
    },
    { query: /^select .* from `order_lines`/, rows: kept },
    partyRead,
    { query: /^COMMIT$/ },
  ]);
  const result = await updateOrder(fixture.db, auth, "company", "order", {
    ...input,
    revision: 1,
    lines: kept.map((line) => ({ ...editedLine, id: String(line.id) })),
  });
  expect(result.order.status).toBe("completed");
  expect(result.order.lines.map((line) => line.status)).toEqual([
    "completed",
    "cancelled",
  ]);
  fixture.done();
});

test("editing an order keeps an unchanged binned party and color", async () => {
  const recent = new Date(Date.now() - 86_400_000).toISOString();
  const oldLine = {
    ...lineRow("line", "order", 0, "open"),
    color_id: "color",
  };
  const fixture = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [orderRow("order", 1)],
    },
    { query: /^select .* from `order_lines`/, rows: [oldLine] },
    {
      query: /^select `id` from `parties`.*for update$/,
      rows: [{ id: "party" }],
      inspect: (query) => expect(query).not.toContain("deleted_at"),
    },
    {
      query: /^select `id`, `deleted_at` from `colors`/,
      rows: [{ id: "color", deleted_at: recent }],
    },
    { query: /^update `orders`/ },
    {
      query: /^select .* from `orders`/,
      rows: [{ ...orderRow("order", 1), revision: 2 }],
    },
    { query: /^select .* from `order_lines`/, rows: [oldLine] },
    partyRead,
    { query: /^COMMIT$/ },
  ]);
  const result = await updateOrder(fixture.db, auth, "company", "order", {
    ...input,
    revision: 1,
    partyId: "party",
    lines: [{ ...input.lines[0], id: "line", colorId: "color" }],
  });
  expect(result.order).toMatchObject({
    partyId: "party",
    revision: 2,
    lines: [{ id: "line", colorId: "color" }],
  });
  fixture.done();
});

test("editing an order rejects switching to a different binned party or color", async () => {
  const recent = new Date(Date.now() - 86_400_000).toISOString();
  const oldLine = lineRow("line", "order", 0, "open");
  const changedParty = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [orderRow("order", 1)],
    },
    { query: /^select .* from `order_lines`/, rows: [oldLine] },
    {
      query: /^select `id` from `parties`.*for update$/,
      inspect: (query) => expect(query).toContain("deleted_at"),
    },
    rollback,
  ]);
  await expect(
    updateOrder(changedParty.db, auth, "company", "order", {
      ...input,
      revision: 1,
      partyId: "deleted-party",
      lines: [{ ...input.lines[0], id: "line" }],
    }),
  ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
  changedParty.done();

  const coloredLine = { ...oldLine, color_id: "color" };
  const changedColor = database([
    ...start,
    {
      query: /^select .* from `orders`.*for update$/,
      rows: [orderRow("order", 1)],
    },
    { query: /^select .* from `order_lines`/, rows: [coloredLine] },
    {
      query: /^select `id` from `parties`.*for update$/,
      rows: [{ id: "party" }],
    },
    {
      query: /^select `id`, `deleted_at` from `colors`/,
      rows: [{ id: "other-color", deleted_at: recent }],
    },
    rollback,
  ]);
  await expect(
    updateOrder(changedColor.db, auth, "company", "order", {
      ...input,
      revision: 1,
      lines: [{ ...input.lines[0], id: "line", colorId: "other-color" }],
    }),
  ).rejects.toMatchObject({
    code: "invalid_request",
    status: 400,
    field: "lines",
  });
  changedColor.done();
});

import { getOrder } from "./orders";
import {
  challanRecordSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
} from "@kataria-syntex/shared/challan";

function linkedRow(id: string, kind: string, orderId: string, data: unknown) {
  return {
    id,
    kind,
    order_id: orderId,
    data: JSON.stringify(data),
  };
}

test("order detail carries live progress and every linked document", async () => {
  const send = jobWorkSendRecordSchema.parse({
    companyId: "company",
    date: "2026-11-03",
    jobWorkerId: "worker",
    jobWorkerName: "Shree Dyers",
    rows: [
      {
        key: "row-1",
        boxNo: "B-1",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "21",
        lessKg: "1",
      },
    ],
    id: "send",
    revision: 1,
    updatedAt: timestamp,
    sendNo: "JW1-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGrossKg: 21,
    totalLessKg: 1,
    totalNetKg: 20,
  });
  const receive = jobWorkReceiveRecordSchema.parse({
    companyId: "company",
    date: "2026-11-04",
    jobWorkerId: "worker",
    jobWorkerName: "Shree Dyers",
    rows: [
      {
        key: "row-1",
        boxNo: "B-2",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "19",
        baseTareKg: "",
        lessKg: null,
        isReject: false,
        rejectNote: "",
      },
    ],
    id: "receive",
    revision: 1,
    updatedAt: timestamp,
    receiveNo: "JWR-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGoodKg: 19,
    totalRejectKg: 0,
    totalGrossKg: 19,
    totalLessKg: 0,
    totalNetKg: 19,
  });
  const challan = challanRecordSchema.parse({
    companyId: "company",
    challanType: "delivery",
    seriesCode: "DC1",
    date: "2026-11-05",
    partyId: "party",
    partyName: "Customer",
    customHeading: "",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    rows: [
      {
        key: "row-1",
        boxNo: "B-1",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "18",
        lessKg: "0",
      },
    ],
    id: "challan",
    revision: 1,
    updatedAt: timestamp,
    challanNo: "DC1-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGrossKg: 18,
    totalLessKg: 0,
    totalNetKg: 18,
  });
  const customChallan = challanRecordSchema.parse({
    companyId: "company",
    challanType: "custom",
    seriesCode: "CH1",
    date: "2026-11-06",
    partyId: "party",
    partyName: "Customer",
    customHeading: "Gate pass",
    orderId: "order",
    orderNo: "ORD-1",
    deliveryLocationId: null,
    deliveryLocationLabel: "",
    remarks: "",
    rows: [
      {
        key: "row-1",
        boxNo: "",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "40",
        lessKg: "0",
      },
    ],
    id: "challan-custom",
    revision: 1,
    updatedAt: timestamp,
    challanNo: "CH1-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGrossKg: 40,
    totalLessKg: 0,
    totalNetKg: 40,
  });
  const fixture = database([
    { query: /^select .* from `orders`/, rows: [orderRow("order", 1)] },
    {
      query: /^select .* from `order_lines`/,
      rows: [
        {
          ...lineRow("line", "order", 0, "open"),
          target_kg: 100,
          target_cones: 10,
        },
      ],
    },
    partyRead,
    {
      query: /^select .* from `operation_records`/,
      rows: [
        linkedRow("send", "job_work_send", "order", send),
        linkedRow("receive", "job_work_receive", "order", receive),
        linkedRow("challan", "challan", "order", challan),
        linkedRow("challan-custom", "challan", "order", customChallan),
      ],
    },
    // Send hydration reads the receives naming the linked sends once; the
    // test receive carries no send links, so the read comes back empty and
    // the same result feeds the credit split.
    {
      query:
        /^select .* from `operation_records`.*job_work_receive.*json_contains/,
      rows: [],
    },
  ]);
  const result = await getOrder(fixture.db, "order", "company");
  expect(result.order.progress).toEqual({
    orderedKg: 100,
    orderedCones: 10,
    sentKg: 20,
    sentCones: 5,
    receivedKg: 19,
    receivedCones: 5,
    dispatchedKg: 18,
    dispatchedCones: 5,
  });
  const linked = result.linkedRecords ?? [];
  expect(linked.map((item) => item.kind).sort()).toEqual([
    "challan",
    "job_work_receive",
    "job_work_send",
  ]);
  expect(linked.find((item) => item.kind === "challan")).toMatchObject({
    id: "challan",
    number: "DC1-1",
    partyName: "Customer",
    netKg: 18,
    cones: 5,
    status: "delivery",
  });
  expect(linked.some((item) => item.id === "challan-custom")).toBe(false);
  // The send badge reflects its derived pending status, not a stored field.
  expect(linked.find((item) => item.kind === "job_work_send")).toMatchObject({
    id: "send",
    status: "open",
  });
  fixture.done();
});

test("order detail reuses one receive scan for hydration and the shared-receive split", async () => {
  const sendA = jobWorkSendRecordSchema.parse({
    companyId: "company",
    date: "2026-11-03",
    jobWorkerId: "worker",
    jobWorkerName: "Shree Dyers",
    rows: [
      {
        key: "row-1",
        boxNo: "B-1",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "20",
        lessKg: "0",
      },
    ],
    id: "send-a",
    revision: 1,
    updatedAt: timestamp,
    sendNo: "JW1-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
  });
  const sendB = jobWorkSendRecordSchema.parse({
    ...sendA,
    id: "send-b",
    sendNo: "JW1-2",
  });
  const shared = jobWorkReceiveRecordSchema.parse({
    companyId: "company",
    date: "2026-11-04",
    jobWorkerId: "worker",
    jobWorkerName: "Shree Dyers",
    sendLinks: [
      { sendId: "send-b", sendNo: "JW1-2" },
      { sendId: "send-a", sendNo: "JW1-1" },
    ],
    rows: [
      {
        key: "row-1",
        boxNo: "B-2",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "12",
        baseTareKg: "",
        lessKg: null,
        isReject: false,
        rejectNote: "",
      },
    ],
    id: "recv-shared",
    revision: 1,
    updatedAt: timestamp,
    receiveNo: "JWR-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGoodKg: 12,
    totalRejectKg: 0,
    totalGrossKg: 12,
    totalLessKg: 0,
    totalNetKg: 12,
  });
  const fixture = database([
    { query: /^select .* from `orders`/, rows: [orderRow("order", 1)] },
    {
      query: /^select .* from `order_lines`/,
      rows: [
        {
          ...lineRow("line", "order", 0, "open"),
          target_kg: 100,
          target_cones: 10,
        },
      ],
    },
    partyRead,
    {
      query: /^select .* from `operation_records`/,
      rows: [linkedRow("send-a", "job_work_send", "order", sendA)],
    },
    {
      query:
        /^select .* from `operation_records`.*job_work_receive.*json_contains/,
      rows: [
        {
          id: "recv-shared",
          data: JSON.stringify(shared),
          send_ids: JSON.stringify(["send-b", "send-a"]),
        },
      ],
    },
    {
      query:
        /^select .* from `operation_records`.*`id` in \('send-b'\).*order by/,
      rows: [{ id: "send-b", data: JSON.stringify(sendB) }],
    },
    {
      query:
        /^select .* from `operation_records`.*job_work_receive.*json_contains.*'send-b'/,
      rows: [{ id: "recv-shared", data: JSON.stringify(shared) }],
    },
  ]);
  const result = await getOrder(fixture.db, "order", "company");
  // The shared receive fills send-b first, so the linked send-a stays open
  // and the order has received nothing yet.
  expect(result.order.progress).toEqual({
    orderedKg: 100,
    orderedCones: 10,
    sentKg: 20,
    sentCones: 5,
    receivedKg: 0,
    receivedCones: 0,
    dispatchedKg: 0,
    dispatchedCones: 0,
  });
  expect(
    result.linkedRecords?.find((item) => item.kind === "job_work_send"),
  ).toMatchObject({ id: "send-a", status: "open" });
  fixture.done();
});

test("order progress splits a shared receive across linked sends without a sibling fetch", async () => {
  const sendA = jobWorkSendRecordSchema.parse({
    companyId: "company",
    date: "2026-11-03",
    jobWorkerId: "worker",
    jobWorkerName: "Shree Dyers",
    rows: [
      {
        key: "row-1",
        boxNo: "B-1",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "20",
        lessKg: "0",
      },
    ],
    id: "send-a",
    revision: 1,
    updatedAt: timestamp,
    sendNo: "JW1-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
  });
  const sendB = jobWorkSendRecordSchema.parse({
    ...sendA,
    id: "send-b",
    sendNo: "JW1-2",
  });
  const shared = jobWorkReceiveRecordSchema.parse({
    companyId: "company",
    date: "2026-11-04",
    jobWorkerId: "worker",
    jobWorkerName: "Shree Dyers",
    sendLinks: [
      { sendId: "send-b", sendNo: "JW1-2" },
      { sendId: "send-a", sendNo: "JW1-1" },
    ],
    rows: [
      {
        key: "row-1",
        boxNo: "B-2",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "12",
        baseTareKg: "",
        lessKg: null,
        isReject: false,
        rejectNote: "",
      },
    ],
    id: "recv-shared",
    revision: 1,
    updatedAt: timestamp,
    receiveNo: "JWR-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGoodKg: 12,
    totalRejectKg: 0,
    totalGrossKg: 12,
    totalLessKg: 0,
    totalNetKg: 12,
  });
  const fixture = database([
    { query: /^select .* from `orders`/, rows: [orderRow("order", 1)] },
    {
      query: /^select .* from `order_lines`/,
      rows: [
        {
          ...lineRow("line", "order", 0, "open"),
          target_kg: 100,
          target_cones: 10,
        },
      ],
    },
    partyRead,
    {
      query: /^select .* from `operation_records`/,
      rows: [
        linkedRow("send-a", "job_work_send", "order", sendA),
        linkedRow("send-b", "job_work_send", "order", sendB),
      ],
    },
    {
      query:
        /^select .* from `operation_records`.*job_work_receive.*json_contains/,
      rows: [
        {
          id: "recv-shared",
          data: JSON.stringify(shared),
          send_ids: JSON.stringify(["send-b", "send-a"]),
        },
      ],
    },
  ]);
  const result = await getOrder(fixture.db, "order", "company");
  expect(result.order.progress).toEqual({
    orderedKg: 100,
    orderedCones: 10,
    sentKg: 40,
    sentCones: 10,
    receivedKg: 12,
    receivedCones: 5,
    dispatchedKg: 0,
    dispatchedCones: 0,
  });
  expect(
    result.linkedRecords
      ?.filter((item) => item.kind === "job_work_send")
      .map((item) => [item.id, item.status]),
  ).toEqual([
    ["send-b", "partial"],
    ["send-a", "open"],
  ]);
  fixture.done();
});

test("order detail credits a shared receive after the sibling's earlier receive", async () => {
  const sendA = jobWorkSendRecordSchema.parse({
    companyId: "company",
    date: "2026-11-03",
    jobWorkerId: "worker",
    jobWorkerName: "Shree Dyers",
    rows: [
      {
        key: "row-1",
        boxNo: "B-1",
        lotNo: "LOT-1",
        denier: "75D",
        colorId: null,
        colorLabel: "",
        bags: "1",
        cones: "5",
        grossKg: "20",
        lessKg: "0",
      },
    ],
    id: "send-a",
    revision: 1,
    updatedAt: timestamp,
    sendNo: "JW1-1",
    reason: "",
    totalRows: 1,
    totalBags: 1,
    totalCones: 5,
    totalGrossKg: 20,
    totalLessKg: 0,
    totalNetKg: 20,
  });
  const sendB = jobWorkSendRecordSchema.parse({
    ...sendA,
    id: "send-b",
    sendNo: "JW1-2",
  });
  const receive = (id: string, date: string, links: string[], kg: number) =>
    jobWorkReceiveRecordSchema.parse({
      companyId: "company",
      date,
      jobWorkerId: "worker",
      jobWorkerName: "Shree Dyers",
      sendLinks: links.map((sendId) => ({
        sendId,
        sendNo: sendId === "send-a" ? "JW1-1" : "JW1-2",
      })),
      rows: [
        {
          key: "row-1",
          boxNo: "B-2",
          lotNo: "LOT-1",
          denier: "75D",
          colorId: null,
          colorLabel: "",
          bags: "1",
          cones: "5",
          grossKg: String(kg),
          baseTareKg: "",
          lessKg: null,
          isReject: false,
          rejectNote: "",
        },
      ],
      id,
      revision: 1,
      updatedAt: timestamp,
      receiveNo: "JWR-1",
      reason: "",
      totalRows: 1,
      totalBags: 1,
      totalCones: 5,
      totalGoodKg: kg,
      totalRejectKg: 0,
      totalGrossKg: kg,
      totalLessKg: 0,
      totalNetKg: kg,
    });
  const recvB = receive("recv-b", "2026-11-03", ["send-b"], 15);
  const recvShared = receive(
    "recv-shared",
    "2026-11-04",
    ["send-b", "send-a"],
    12,
  );
  const fixture = database([
    { query: /^select .* from `orders`/, rows: [orderRow("order", 1)] },
    {
      query: /^select .* from `order_lines`/,
      rows: [
        {
          ...lineRow("line", "order", 0, "open"),
          target_kg: 100,
          target_cones: 10,
        },
      ],
    },
    partyRead,
    {
      query: /^select .* from `operation_records`/,
      rows: [linkedRow("send-a", "job_work_send", "order", sendA)],
    },
    {
      query:
        /^select .* from `operation_records`.*job_work_receive.*json_contains/,
      rows: [
        {
          id: "recv-shared",
          data: JSON.stringify(recvShared),
          send_ids: JSON.stringify(["send-b", "send-a"]),
        },
      ],
    },
    {
      query:
        /^select .* from `operation_records`.*`id` in \('send-b'\).*order by/,
      rows: [{ id: "send-b", data: JSON.stringify(sendB) }],
    },
    {
      query:
        /^select .* from `operation_records`.*job_work_receive.*json_contains.*'send-b'/,
      rows: [
        { id: "recv-shared", data: JSON.stringify(recvShared) },
        { id: "recv-b", data: JSON.stringify(recvB) },
      ],
    },
  ]);
  const result = await getOrder(fixture.db, "order", "company");
  // recv-b fills send-b first, so the shared receive leaves send-a 7 kg and
  // 5 cones instead of crediting it whole.
  expect(result.order.progress).toMatchObject({
    receivedKg: 7,
    receivedCones: 5,
  });
  expect(
    result.linkedRecords?.find((item) => item.kind === "job_work_send"),
  ).toMatchObject({ id: "send-a", status: "partial" });
  fixture.done();
});
