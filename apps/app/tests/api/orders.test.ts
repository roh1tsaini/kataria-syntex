import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import { writeAuthority } from "../../src/server/db/auth-fixture";
import { databaseEnv, headers, sessionReply } from "./session-fixture";

afterEach(() => mock.restore());

const operationHeaders = {
  "X-Operation-Id": "b2877f59-9bea-4606-9444-6c830c821817",
  "X-Operation-Created-At": new Date().toISOString(),
};

const entry = {
  partyId: "party",
  deliveryLocationId: null,
  denier: "120D",
  colorId: null,
  jobWorkerId: null,
  targetKg: null,
  targetCones: null,
  dueDate: null,
  notes: null,
};
const order = {
  companyId: "company",
  date: "2026-11-22",
  orders: [entry],
};
const updateBody = {
  ...entry,
  date: "2026-11-22",
  revision: 1,
};
const statusBody = {
  status: "completed",
  reason: null,
  revision: 1,
};

function emptyReply() {
  return Response.json(
    { rows: [], types: [], rowsAffected: 0 },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function rowReply(row: Record<string, string | number | null>) {
  return Response.json(
    {
      rows: [
        Object.values(row).map((value) =>
          value === null ? null : String(value),
        ),
      ],
      types: Object.entries(row).map(([name, value]) => ({
        name,
        type: typeof value === "number" ? "INT" : "VARCHAR",
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function authorityReply(query: string, userId: string): Response | null {
  for (const entry of writeAuthority(userId)) {
    if (!entry.query.test(query)) continue;
    const row = entry.row;
    if (query.includes("from `users`"))
      return rowReply({
        id: row.id ?? null,
        name: row.name ?? null,
        phone: row.phone ?? null,
        email: row.email ?? null,
        status: row.status ?? null,
        auth_version: row.auth_version ?? null,
      });
    if (query.includes("from `devices`"))
      return rowReply({
        id: row.id ?? null,
        revoked_at: row.revoked_at ?? null,
        last_seen_at: row.last_seen_at ?? null,
      });
    return rowReply({
      id: row.id ?? null,
      revoked_at: row.revoked_at ?? null,
      expires_at: row.expires_at ?? null,
    });
  }
  return null;
}

describe("orders route validation", () => {
  test.each([
    [
      "due date before order",
      { ...order, orders: [{ ...entry, dueDate: "2026-11-21" }] },
    ],
    ["client order id", { ...order, orders: [{ ...entry, id: "client" }] }],
    ["empty orders", { ...order, orders: [] }],
    [
      "excess kg precision",
      { ...order, orders: [{ ...entry, targetKg: 1.0001 }] },
    ],
    ["zero kg", { ...order, orders: [{ ...entry, targetKg: 0 }] }],
    ["negative kg", { ...order, orders: [{ ...entry, targetKg: -1 }] }],
    ["zero cones", { ...order, orders: [{ ...entry, targetCones: 0 }] }],
    [
      "fractional cones",
      { ...order, orders: [{ ...entry, targetCones: 1.5 }] },
    ],
  ])("rejects %s before business SQL", async (_name, body) => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply(),
    );
    const response = await app.request(
      "/api/orders",
      {
        method: "POST",
        headers: {
          ...headers,
          ...operationHeaders,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      databaseEnv,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("create requires an operation reference", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply(),
    );
    const response = await app.request(
      "/api/orders",
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(order),
      },
      databaseEnv,
    );
    expect(response.status).toBe(400);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("reads operation receipts and rejects corrupt receipts with 500", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionReply())
      .mockResolvedValueOnce(emptyReply());
    const response = await app.request(
      "/api/orders/operations/b2877f59-9bea-4606-9444-6c830c821817",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "unknown" });
    expect(transport).toHaveBeenCalledTimes(2);

    spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionReply())
      .mockResolvedValueOnce(
        rowReply({
          user_id: "user",
          id: "b2877f59-9bea-4606-9444-6c830c821817",
          created_at: operationHeaders["X-Operation-Created-At"],
          expires_at: operationHeaders["X-Operation-Created-At"],
          scope: "order_create",
          request_hash: "hash",
          state: "committed",
          result_version: 1,
          result: JSON.stringify({ order: { id: "old", lines: [] } }),
        }),
      );
    const corruptReceipt = await app.request(
      "/api/orders/operations/b2877f59-9bea-4606-9444-6c830c821817",
      { headers },
      databaseEnv,
    );
    expect(corruptReceipt.status).toBe(500);
    expect(await corruptReceipt.json()).toEqual({
      error: "internal_server_error",
    });
  });

  test("reads slim picker options", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionReply())
      .mockResolvedValueOnce(
        Response.json(
          {
            rows: [
              [
                "order-1",
                "ORD-7",
                "7",
                "2026-11-22",
                null,
                "party",
                "Customer",
                "75D",
                "color-1",
                "Red",
              ],
            ],
            types: [
              { name: "id", type: "VARCHAR" },
              { name: "order_no", type: "VARCHAR" },
              { name: "number", type: "INT" },
              { name: "date", type: "VARCHAR" },
              { name: "due_date", type: "VARCHAR" },
              { name: "party_id", type: "VARCHAR" },
              { name: "name", type: "VARCHAR" },
              { name: "denier", type: "VARCHAR" },
              { name: "color_id", type: "VARCHAR" },
              { name: "color_name", type: "VARCHAR" },
            ],
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "test-session" } },
        ),
      );
    const response = await app.request(
      "/api/orders/options?company=company",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      orders: [
        {
          id: "order-1",
          orderNo: "ORD-7",
          partyId: "party",
          partyName: "Customer",
          denier: "75D",
          colorId: "color-1",
          colorName: "Red",
        },
      ],
      nextCursor: null,
      prevCursor: null,
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  test("reads order numbering with default prefix when unconfigured", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionReply())
      .mockResolvedValueOnce(emptyReply())
      .mockResolvedValueOnce(emptyReply())
      .mockResolvedValueOnce(emptyReply());
    const response = await app.request(
      "/api/orders/numbering?company=company",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      prefix: "ORD",
      suffix: "",
      resetOnFinancialYear: false,
      nextNumber: 1,
      nextOrderNo: "ORD-1",
    });
    expect(transport).toHaveBeenCalledTimes(4);
  });

  test("uses date query on GET /api/orders/numbering for financial year lookup and rejects invalid dates", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionReply())
      .mockResolvedValueOnce(emptyReply())
      .mockResolvedValueOnce(rowReply({ next_number: 3 }))
      .mockResolvedValueOnce(
        rowReply({
          company_id: "company",
          prefix: "PO-",
          suffix: "",
          reset_on_financial_year: 1,
          updated_at: "2026-11-01T00:00:00.000Z",
        }),
      );
    const response = await app.request(
      "/api/orders/numbering?company=company&date=2027-04-01",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      prefix: "PO-",
      suffix: "",
      resetOnFinancialYear: true,
      nextNumber: 3,
      nextOrderNo: "PO-3",
    });
    const yearQuery = String(transport.mock.calls[2]?.[1]?.body ?? "");
    expect(yearQuery).toContain("2027-28");

    transport.mockResolvedValueOnce(sessionReply());
    const bad = await app.request(
      "/api/orders/numbering?company=company&date=2027-13-40",
      { headers },
      databaseEnv,
    );
    expect(bad.status).toBe(400);
    expect(transport).toHaveBeenCalledTimes(5);
  });

  test("requires edit access for PUT /api/orders/numbering", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply({
        role: "staff",
        access: {
          orders: "view",
          job_work: "hidden",
          challans: "hidden",
          color_recipes: "hidden",
          masters: "hidden",
          delete: false,
        },
      }),
    );
    const response = await app.request(
      "/api/orders/numbering",
      {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: "company",
          prefix: "PO",
          suffix: "",
          resetOnFinancialYear: false,
        }),
      },
      databaseEnv,
    );
    expect(response.status).toBe(403);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test.each([
    "/api/orders?company=company&beforeDate=2026-11-22",
    "/api/orders?company=company&edge=prev",
    "/api/orders?company=company&sort=date&beforeValue=2026-11-22",
    "/api/orders?company=company&sort=number&beforeDate=2026-11-22&beforeId=id&beforeValue=abc",
    "/api/orders?company=company&sort=due&beforeDate=2026-11-22&beforeId=id&beforeValue=bad-date",
    "/api/orders?company=company&sort=party&beforeDate=2026-11-22&beforeId=id",
    "/api/orders/options?company=company&beforeDate=2026-11-22",
  ])("rejects invalid cursor %s", async (path) => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply(),
    );
    const response = await app.request(path, { headers }, databaseEnv);
    expect(response.status).toBe(400);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe("orders route firm scoping", () => {
  test.each([
    ["update", "/api/orders/order-id", "PUT", updateBody],
    ["status", "/api/orders/order-id/status", "POST", statusBody],
    ["delete", "/api/orders/order-id?revision=1", "DELETE", undefined],
  ] as const)(
    "%s requires a company query parameter",
    async (_name, path, method, body) => {
      const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
        sessionReply(),
      );
      const response = await app.request(
        path,
        {
          method,
          headers:
            body === undefined
              ? headers
              : { ...headers, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        databaseEnv,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    ["update", "/api/orders/order-id?company=firm-b", "PUT", updateBody],
    [
      "status",
      "/api/orders/order-id/status?company=firm-b",
      "POST",
      statusBody,
    ],
    [
      "delete",
      "/api/orders/order-id?company=firm-b&revision=1",
      "DELETE",
      undefined,
    ],
  ] as const)(
    "%s returns 404 when the order belongs to another firm",
    async (_name, path, method, body) => {
      const userId = "staff";
      const bodies: string[] = [];
      spyOn(globalThis, "fetch").mockImplementation((async (
        _url: string | URL | Request,
        init?: RequestInit,
      ) => {
        const raw = String(init?.body ?? "");
        const parsed = JSON.parse(raw || "{}") as { query?: string };
        const query = parsed.query ?? "";
        bodies.push(raw);
        if (/^(begin|commit|rollback)$/i.test(query)) return emptyReply();
        if (query.includes("from `sessions`") && !/for update/i.test(query))
          return sessionReply({ userId });
        const authority = authorityReply(query, userId);
        if (authority) return authority;
        if (query.includes("from `orders`")) return emptyReply();
        if (query.includes("from `stock_operations`")) return emptyReply();
        throw new Error(`Unexpected query: ${query}`);
      }) as unknown as typeof fetch);
      const response = await app.request(
        path,
        {
          method,
          headers:
            body === undefined
              ? headers
              : { ...headers, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        databaseEnv,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
      const orderLookup = bodies.find(
        (raw) =>
          raw.includes("from `orders`") && !raw.includes("stock_operations"),
      );
      expect(orderLookup).toContain("company_id");
      expect(orderLookup).toContain("firm-b");
    },
  );
});
