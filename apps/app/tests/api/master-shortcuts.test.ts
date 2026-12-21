import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { array, object, string } from "zod";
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
  "Content-Type": "application/json",
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

/** Session read reply for a staff member whose work role allows masters. */
function session() {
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
          fixtureWorkRoleId,
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
          ...Object.values(fixtureWorkRoleRow).map((value) =>
            value === null ? null : String(value),
          ),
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

function reply(row?: Record<string, string | number | null>) {
  return Response.json(
    {
      rows: row
        ? [
            Object.values(row).map((value) =>
              value === null ? null : String(value),
            ),
          ]
        : [],
      types: row
        ? Object.entries(row).map(([name, value]) => ({
            name,
            type: typeof value === "number" ? "INT" : "VARCHAR",
          }))
        : [],
      rowsAffected: 1,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

/** Ordered replies for one authenticated master write transaction. */
function writeReplies(writes: Response[]) {
  return [
    session(),
    reply(),
    reply({
      id: "staff",
      role: "staff",
      status: "active",
      permission_version: 1,
      work_role_id: fixtureWorkRoleId,
    }),
    reply({
      id: "device",
      revoked_at: null,
      last_seen_at: new Date().toISOString(),
    }),
    reply({
      id: "session",
      revoked_at: null,
      expires_at: "2099-01-01T00:00:00.000Z",
    }),
    reply({ ...fixtureWorkRoleRow }),
    ...writes,
  ];
}

/** History version allocation replies appended by every master save. */
function versionReplies() {
  return [
    reply(),
    reply(),
    reply({ last_version: 0, legacy_max: 0 }),
    reply(),
    reply(),
  ];
}

const partyResponseSchema = object({
  party: object({
    id: string(),
    name: string(),
    locations: array(object({ id: string(), address: string() })),
  }),
});
const qualityResponseSchema = object({
  quality: object({ name: string() }),
});

function post(path: string, body: unknown) {
  return app.request(
    path,
    { method: "POST", headers, body: JSON.stringify(body) },
    databaseEnv,
  );
}

describe("master shortcut creation through the full app", () => {
  test("POST /api/parties creates a party from a name", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply(),
      ...versionReplies(),
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/parties", { name: "Supplier Co" });
    expect(response.status).toBe(201);
    const body = partyResponseSchema.parse(await response.json());
    expect(body.party.name).toBe("Supplier Co");
    expect(typeof body.party.id).toBe("string");
    expect(body.party.locations).toEqual([]);
    expect(transport).toHaveBeenCalledTimes(15);
  });

  test("POST /api/parties stores a delivery address as the first location", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply(),
      reply(),
      ...versionReplies(),
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/parties", {
      name: "Supplier Co",
      deliveryAddress: "  Warehouse 5, Ring Road  ",
    });
    expect(response.status).toBe(201);
    const body = partyResponseSchema.parse(await response.json());
    expect(body.party.name).toBe("Supplier Co");
    expect(body.party.locations).toHaveLength(1);
    expect(body.party.locations[0]?.address).toBe("Warehouse 5, Ring Road");
    expect(typeof body.party.locations[0]?.id).toBe("string");
    // The location insert rides inside the same save transaction.
    expect(
      transport.mock.calls.some((call) =>
        /insert into `locations`/.test(String(call[1]?.body ?? "")),
      ),
    ).toBe(true);
    expect(transport).toHaveBeenCalledTimes(16);
  });

  test("POST /api/parties treats a blank delivery address as no location", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply(),
      ...versionReplies(),
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/parties", {
      name: "Supplier Co",
      deliveryAddress: "   ",
    });
    expect(response.status).toBe(201);
    const body = partyResponseSchema.parse(await response.json());
    expect(body.party.locations).toEqual([]);
    expect(transport).toHaveBeenCalledTimes(15);
  });

  test("POST /api/qualities creates a quality from a name", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply({ key: "lock:master:quality" }),
      reply(),
      reply(),
      ...versionReplies(),
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/qualities", { name: "2/40" });
    expect(response.status).toBe(201);
    const body = qualityResponseSchema.parse(await response.json());
    expect(body.quality.name).toBe("2/40");
    expect(transport).toHaveBeenCalledTimes(16);
  });

  test.each(["/api/parties", "/api/qualities"])(
    "POST %s rejects a missing name before any write",
    async (path) => {
      const transport = spyOn(globalThis, "fetch");
      transport.mockResolvedValueOnce(session());
      const response = await post(path, {});
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test("POST /api/parties rejects a delivery address over 1000 chars", async () => {
    const transport = spyOn(globalThis, "fetch");
    transport.mockResolvedValueOnce(session());
    const response = await post("/api/parties", {
      name: "Supplier Co",
      deliveryAddress: "x".repeat(1001),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("POST /api/qualities rejects a duplicate quality name spelling", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply({ key: "lock:master:quality" }),
      reply({ id: "existing-quality", name: "2/40 SPUN" }),
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    // The duplicate key trims, collapses spaces and folds case, so this
    // spelling collides with the stored "2/40 SPUN".
    const response = await post("/api/qualities", { name: " 2/40  spun " });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "master_name_taken" });
    const lastQuery = String(transport.mock.calls.at(-1)?.[1]?.body ?? "");
    expect(lastQuery).toContain("ROLLBACK");
    expect(
      transport.mock.calls.some((call) =>
        /insert into `qualities`/.test(String(call[1]?.body ?? "")),
      ),
    ).toBe(false);
  });
});
