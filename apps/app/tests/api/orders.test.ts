import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import { writeAuthority } from "../../src/server/db/auth-fixture";
import { databaseEnv, headers, sessionReply } from "./session-fixture";

afterEach(() => mock.restore());

const operationHeaders = {
  "X-Operation-Id": "b2877f59-9bea-4606-9444-6c830c821817",
  "X-Operation-Created-At": new Date().toISOString(),
};

const line = {
  denier: "120D",
  colorId: null,
  targetKg: null,
  targetCones: null,
  notes: null,
};
const order = {
  companyId: "company",
  partyId: "party",
  date: "2026-11-22",
  lines: [line],
};
const updateBody = {
  date: "2026-11-22",
  dueDate: null,
  partyId: "party",
  deliveryLocationId: null,
  notes: null,
  lines: [line],
  revision: 1,
};
const statusBody = {
  target: "order",
  status: "completed",
  reason: null,
  revision: 1,
};
const restorePath = (id = "order-id") => `/api/orders/${id}/versions/1/restore`;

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
    ["due date before order", { ...order, dueDate: "2026-11-21" }],
    ["client line id", { ...order, lines: [{ ...line, id: "client" }] }],
    ["empty lines", { ...order, lines: [] }],
    [
      "excess kg precision",
      { ...order, lines: [{ ...line, targetKg: 1.0001 }] },
    ],
    ["zero kg", { ...order, lines: [{ ...line, targetKg: 0 }] }],
    ["negative kg", { ...order, lines: [{ ...line, targetKg: -1 }] }],
    ["zero cones", { ...order, lines: [{ ...line, targetCones: 0 }] }],
    ["fractional cones", { ...order, lines: [{ ...line, targetCones: 1.5 }] }],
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

  test("reads operation receipts for any signed-in user", async () => {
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
                "7",
                "2026-11-22",
                null,
                "party",
                "Customer",
                "75D",
                "color-1",
              ],
            ],
            types: [
              { name: "id", type: "VARCHAR" },
              { name: "number", type: "INT" },
              { name: "date", type: "VARCHAR" },
              { name: "due_date", type: "VARCHAR" },
              { name: "party_id", type: "VARCHAR" },
              { name: "name", type: "VARCHAR" },
              { name: "denier", type: "VARCHAR" },
              { name: "color_id", type: "VARCHAR" },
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
          number: 7,
          partyId: "party",
          partyName: "Customer",
          firstLine: { denier: "75D", colorId: "color-1" },
        },
      ],
      nextCursor: null,
      prevCursor: null,
    });
    expect(transport).toHaveBeenCalledTimes(2);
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
    ["history", "/api/orders/order-id/history", "GET", undefined],
    ["restore", restorePath(), "POST", undefined],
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
    [
      "history",
      "/api/orders/order-id/history?company=firm-b",
      "GET",
      undefined,
    ],
    ["restore", `${restorePath()}?company=firm-b`, "POST", undefined],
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
