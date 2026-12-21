import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

afterEach(() => mock.restore());

const token = "A".repeat(43);
const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
};
const operationHeaders = {
  "X-Operation-Id": "b2877f59-9bea-4606-9444-6c830c821817",
  "X-Operation-Created-At": new Date().toISOString(),
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

function session(
  role = "staff",
  assigned = false,
  permissions = fixtureWorkRoleRow.permissions,
) {
  const now = new Date();
  return Response.json(
    {
      rows: [
        [
          "staff",
          "Staff member",
          "staff.member",
          "+919987654321",
          null,
          "session",
          "device",
          "Browser",
          "web",
          role,
          "active",
          "1",
          assigned ? fixtureWorkRoleId : null,
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
          ...Object.values(
            assigned
              ? { ...fixtureWorkRoleRow, permissions, all_work_permissions: 0 }
              : Object.fromEntries(
                  Object.keys(fixtureWorkRoleRow).map((key) => [key, null]),
                ),
          ).map((value) => (value === null ? null : String(value))),
        ],
      ],
      types: [
        { name: "user_id", type: "VARCHAR" },
        { name: "name", type: "VARCHAR" },
        { name: "username", type: "VARCHAR" },
        { name: "phone", type: "VARCHAR" },
        { name: "email", type: "VARCHAR" },
        { name: "session_id", type: "VARCHAR" },
        { name: "device_id", type: "VARCHAR" },
        { name: "device_label", type: "VARCHAR" },
        { name: "device_platform", type: "VARCHAR" },
        { name: "role", type: "VARCHAR" },
        { name: "status", type: "VARCHAR" },
        { name: "permission_version", type: "INT" },
        { name: "work_role_id", type: "VARCHAR" },
        { name: "session_revoked_at", type: "VARCHAR" },
        { name: "device_revoked_at", type: "VARCHAR" },
        { name: "expires_at", type: "VARCHAR" },
        { name: "last_seen_at", type: "VARCHAR" },
        ...Object.entries(fixtureWorkRoleRow).map(([name, value]) => ({
          name,
          type: typeof value === "number" ? "INT" : "VARCHAR",
        })),
      ],
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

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

function authorized(permissions: string[]) {
  return spyOn(globalThis, "fetch").mockResolvedValueOnce(
    session("staff", true, JSON.stringify(permissions)),
  );
}

describe("orders route validation and permissions", () => {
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
    const transport = authorized(["orders.manage"]);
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
    const transport = authorized(["orders.manage"]);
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

  test("orders.view cannot read operation receipts", async () => {
    const transport = authorized(["orders.view"]);
    const response = await app.request(
      "/api/orders/operations/b2877f59-9bea-4606-9444-6c830c821817",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(403);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("orders.view reads slim picker options", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        session("staff", true, JSON.stringify(["orders.view"])),
      )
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
    const transport = authorized(["orders.view"]);
    const response = await app.request(path, { headers }, databaseEnv);
    expect(response.status).toBe(400);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["POST", "/api/orders"],
    ["PUT", "/api/orders/id"],
    ["POST", "/api/orders/id/status"],
    ["DELETE", "/api/orders/id?revision=1"],
    ["POST", "/api/orders/id/versions/1/restore"],
    ["POST", "/api/recycle-bin/order/id/restore"],
  ])("orders.view cannot write %s %s", async (method, path) => {
    const transport = authorized(["orders.view"]);
    const response = await app.request(path, { method, headers }, databaseEnv);
    expect(response.status).toBe(403);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test.each([
    "/api/orders?company=company",
    "/api/orders/options?company=company",
    "/api/orders/id",
  ])("stock.view cannot read %s", async (path) => {
    const transport = authorized(["stock.view"]);
    const response = await app.request(path, { headers }, databaseEnv);
    expect(response.status).toBe(403);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
