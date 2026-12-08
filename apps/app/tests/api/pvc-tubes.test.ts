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
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;
const jsonHeaders = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
  "Content-Type": "application/json",
};

/** The signed-in session the real auth layer reads for a staff member. */
function session(permissions: readonly string[], assigned = true) {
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
          "staff",
          "active",
          "1",
          assigned ? fixtureWorkRoleId : null,
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
          ...Object.values(
            assigned
              ? {
                  ...fixtureWorkRoleRow,
                  permissions: JSON.stringify(permissions),
                  all_work_permissions: 0,
                }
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

/** An empty result for whichever tube query arrives. */
function emptyReply() {
  return Response.json(
    { rows: [], types: [], rowsAffected: 0 },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function tubeQuery(body: string | undefined) {
  return Boolean(body && /pvc_tube_(items|ledger)/.test(body));
}

describe("PVC-tube routes", () => {
  test("refuse an anonymous request before any business read", async () => {
    const transport = spyOn(globalThis, "fetch");
    const response = await app.request(
      "/api/pvc-tubes/items",
      { headers: { "X-App-Version": APP_VERSION } },
      databaseEnv,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(transport).not.toHaveBeenCalled();
  });

  test("refuse a work role without stock view or PVC permission", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(["orders.view"]),
    );
    const response = await app.request(
      "/api/pvc-tubes/items",
      { headers: jsonHeaders },
      databaseEnv,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("list tube items for a stock viewer", async () => {
    spyOn(globalThis, "fetch").mockImplementation((async (
      _input: unknown,
      init?: RequestInit,
    ) =>
      tubeQuery(init?.body?.toString())
        ? emptyReply()
        : session(["stock.view"])) as unknown as typeof fetch);
    const response = await app.request(
      "/api/pvc-tubes/items",
      { headers: jsonHeaders },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ items: [] });
  });

  test("a rejected tube save never reaches the database", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(["pvc.manage"]),
    );
    const missingOpeningYear = await app.request(
      "/api/pvc-tubes/items",
      {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          supplierId: "supplier",
          size: "57x170",
          piecesPerBag: 350,
          lossPercent: 2,
          openingKg: 0,
        }),
      },
      databaseEnv,
    );
    expect(missingOpeningYear.status).toBe(400);
    expect(await missingOpeningYear.json()).toEqual({
      error: "invalid_request",
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("a save without the operation reference is refused before writing", async () => {
    spyOn(globalThis, "fetch").mockResolvedValueOnce(session(["pvc.manage"]));
    const response = await app.request(
      "/api/pvc-tubes/items",
      {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          supplierId: "supplier",
          size: "57x170",
          piecesPerBag: 350,
          lossPercent: 2,
          openingKg: 0,
          openingYear: "2026-27",
        }),
      },
      databaseEnv,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });

  test("a movement must name the item in its path and its body", async () => {
    spyOn(globalThis, "fetch").mockResolvedValueOnce(session(["pvc.manage"]));
    const response = await app.request(
      "/api/pvc-tubes/items/tube-1/entries",
      {
        method: "POST",
        headers: {
          ...jsonHeaders,
          "X-Operation-Id": crypto.randomUUID(),
          "X-Operation-Created-At": new Date().toISOString(),
        },
        body: JSON.stringify({
          itemId: "tube-2",
          direction: "out",
          date: "2026-11-24",
          challanNo: null,
          bags: null,
          pieces: null,
          kg: 40,
        }),
      },
      databaseEnv,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });

  test("an unknown operation receipt resolves as unknown", async () => {
    spyOn(globalThis, "fetch").mockImplementation((async (
      _input: unknown,
      init?: RequestInit,
    ) => {
      const body = init?.body?.toString() ?? "";
      return /stock_operations/.test(body)
        ? emptyReply()
        : session(["pvc.manage"]);
    }) as unknown as typeof fetch);
    const response = await app.request(
      `/api/pvc-tubes/operations/${crypto.randomUUID()}`,
      { headers: jsonHeaders },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "unknown" });
  });

  test("ledger pagination params are validated before any business read", async () => {
    for (const suffix of [
      "?limit=0",
      "?limit=101",
      "?beforeDate=2026-11-24",
      // Date and id without the creation time would skip same-day entries.
      "?beforeDate=2026-11-24&beforeId=tube-1",
      "?beforeCreatedAt=2026-11-24T10:00:00.000Z&beforeId=tube-1",
    ]) {
      const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
        session(["pvc.manage"]),
      );
      const response = await app.request(
        `/api/pvc-tubes/items/tube-1${suffix}`,
        { headers: jsonHeaders },
        databaseEnv,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
      expect(transport).toHaveBeenCalledTimes(1);
      transport.mockRestore();
    }
  });

  test("a whole ledger cursor reaches the ledger read", async () => {
    spyOn(globalThis, "fetch").mockImplementation((async (
      _input: unknown,
      init?: RequestInit,
    ) =>
      tubeQuery(init?.body?.toString())
        ? emptyReply()
        : session(["pvc.manage"])) as unknown as typeof fetch);
    const response = await app.request(
      "/api/pvc-tubes/items/tube-1?beforeDate=2026-11-24&beforeCreatedAt=2026-11-24T10%3A00%3A00.000Z&beforeId=tube-1",
      { headers: jsonHeaders },
      databaseEnv,
    );
    // The fixture tube does not exist, so passing validation reads as 404.
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  test("an unknown ledger id is a 404", async () => {
    spyOn(globalThis, "fetch").mockImplementation((async (
      _input: unknown,
      init?: RequestInit,
    ) =>
      tubeQuery(init?.body?.toString())
        ? emptyReply()
        : session(["stock.view"])) as unknown as typeof fetch);
    const response = await app.request(
      "/api/pvc-tubes/items/00000000-0000-4000-8000-000000000001",
      { headers: jsonHeaders },
      databaseEnv,
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  test("stock.view cannot create or edit tube items or movements", async () => {
    for (const [method, path, body] of [
      [
        "POST",
        "/api/pvc-tubes/items",
        {
          supplierId: "supplier",
          size: "57x170",
          piecesPerBag: 350,
          lossPercent: 2,
          openingKg: 0,
          openingYear: "2026-27",
        },
      ],
      [
        "PUT",
        "/api/pvc-tubes/items/tube-1",
        {
          supplierId: "supplier",
          size: "57x170",
          piecesPerBag: 350,
          lossPercent: 2,
          openingKg: 0,
          openingYear: "2026-27",
        },
      ],
      [
        "POST",
        "/api/pvc-tubes/items/tube-1/entries",
        {
          itemId: "tube-1",
          direction: "out",
          date: "2026-11-24",
          challanNo: null,
          bags: null,
          pieces: null,
          kg: 40,
        },
      ],
      [
        "PUT",
        "/api/pvc-tubes/entries/entry-1",
        {
          itemId: "tube-1",
          direction: "out",
          date: "2026-11-24",
          challanNo: null,
          bags: null,
          pieces: null,
          kg: 40,
        },
      ],
    ] as const) {
      const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
        session(["stock.view"]),
      );
      const response = await app.request(
        path,
        {
          method,
          headers: {
            ...jsonHeaders,
            "X-Operation-Id": crypto.randomUUID(),
            "X-Operation-Created-At": new Date().toISOString(),
          },
          body: JSON.stringify(body),
        },
        databaseEnv,
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
      expect(transport).toHaveBeenCalledTimes(1);
      transport.mockRestore();
    }
  });
});
