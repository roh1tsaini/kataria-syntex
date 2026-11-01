import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Hono } from "hono";
import { newMaster } from "@kataria-syntex/shared";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  buildDeviceMeta,
  setSessionCookie,
  type AuthEnv,
} from "../../src/server/routes/auth-shared";

afterEach(() => mock.restore());

const token = "A".repeat(43);
const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

function session(role = "packer") {
  const now = new Date();
  return Response.json(
    {
      rows: [
        [
          "staff",
          "Staff member",
          "+919987654321",
          null,
          "session",
          "device",
          "Browser",
          "web",
          role,
          "active",
          "1",
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
        ],
      ],
      types: [
        { name: "user_id", type: "VARCHAR" },
        { name: "name", type: "VARCHAR" },
        { name: "phone", type: "VARCHAR" },
        { name: "email", type: "VARCHAR" },
        { name: "session_id", type: "VARCHAR" },
        { name: "device_id", type: "VARCHAR" },
        { name: "device_label", type: "VARCHAR" },
        { name: "device_platform", type: "VARCHAR" },
        { name: "role", type: "VARCHAR" },
        { name: "status", type: "VARCHAR" },
        { name: "permission_version", type: "INT" },
        { name: "session_revoked_at", type: "VARCHAR" },
        { name: "device_revoked_at", type: "VARCHAR" },
        { name: "expires_at", type: "VARCHAR" },
        { name: "last_seen_at", type: "VARCHAR" },
      ],
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function databaseReply(row?: Record<string, string | number | null>) {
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
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

describe("business role enforcement through actual Hono routes", () => {
  test.each([
    ["GET", "/api/raw-material?company=company"],
    ["POST", "/api/raw-material"],
    ["GET", "/api/raw-material/record/history"],
    ["POST", "/api/raw-material/record/versions/1/restore"],
    ["GET", "/api/masters/company"],
    ["POST", "/api/masters/company"],
    ["GET", "/api/job-work?company=company"],
    ["POST", "/api/job-work/send"],
    ["GET", "/api/recycle-bin"],
    ["POST", "/api/recycle-bin/raw_entry/record/restore"],
    ["POST", "/api/companies"],
    ["POST", "/api/parties"],
    ["POST", "/api/qualities"],
  ])("Packer cannot use %s %s", async (method, path) => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(),
    );
    const result = await app.request(path, { method, headers }, databaseEnv);
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ error: "forbidden" });
    // Authentication may query once; forbidden business reads/writes must never run.
    expect(transport).toHaveBeenCalledTimes(1);
    const body = transport.mock.calls[0]?.[1]?.body;
    expect(typeof body).toBe("string");
    expect(body).toContain("sessions");
  });

  test("an unknown stored role cannot authenticate", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session("owner"),
    );
    const result = await app.request(
      "/api/raw-material?company=company",
      { headers },
      databaseEnv,
    );
    expect(result.status).toBe(401);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  for (const path of ["/api/qualities", "/api/masters/quality"]) {
    test.each([
      { name: "role reduced", table: 0, patch: { role: "packer" } },
      { name: "account disabled", table: 0, patch: { status: "disabled" } },
      {
        name: "permissions changed",
        table: 0,
        patch: { permission_version: 2 },
      },
      {
        name: "device revoked",
        table: 1,
        patch: { revoked_at: new Date().toISOString() },
      },
      {
        name: "session revoked",
        table: 2,
        patch: { revoked_at: new Date().toISOString() },
      },
    ])(
      `write through ${path} is denied if $name after request authentication`,
      async ({ table, patch }) => {
        const locked: Record<string, string | number | null>[] = [
          {
            id: "staff",
            role: "admin",
            status: "active",
            permission_version: 1,
          },
          {
            id: "device",
            revoked_at: null,
            last_seen_at: new Date().toISOString(),
          },
          {
            id: "session",
            revoked_at: null,
            expires_at: "2099-01-01T00:00:00.000Z",
          },
        ];
        Object.assign(locked[table], patch);
        const transport = spyOn(globalThis, "fetch");
        for (const reply of [
          session("admin"),
          databaseReply(),
          ...locked.map(databaseReply),
          databaseReply(),
        ])
          transport.mockResolvedValueOnce(reply);
        const result = await app.request(
          path,
          {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ ...newMaster("quality"), name: "Quality" }),
          },
          databaseEnv,
        );
        expect(result.status).toBe(403);
        expect(await result.json()).toEqual({ error: "forbidden" });
        expect(transport).toHaveBeenCalledTimes(6);
        expect(transport.mock.calls[2]?.[1]?.body).toContain("users");
        expect(transport.mock.calls[3]?.[1]?.body).toContain("devices");
        expect(transport.mock.calls[4]?.[1]?.body).toContain("sessions");
        expect(transport.mock.calls[5]?.[1]?.body).toContain("ROLLBACK");
        expect(
          transport.mock.calls.some(
            (call) =>
              typeof call[1]?.body === "string" &&
              /insert into/.test(call[1].body),
          ),
        ).toBe(false);
      },
    );
  }

  test.each([`Basic ${token}`, token, `Bearer ${"x".repeat(200)}`])(
    "malformed Authorization is rejected before SQL: %s",
    async (Authorization) => {
      const transport = spyOn(globalThis, "fetch");
      const result = await app.request("/api/raw-material", {
        headers: { ...headers, Authorization },
      });
      expect(result.status).toBe(401);
      expect(transport).not.toHaveBeenCalled();
    },
  );

  test("conflicting cookie and bearer identities are rejected before SQL", async () => {
    const transport = spyOn(globalThis, "fetch");
    const result = await app.request("/api/raw-material", {
      headers: { ...headers, Cookie: `kc_session=${"B".repeat(43)}` },
    });
    expect(result.status).toBe(401);
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("device and cookie security", () => {
  test("native installation identity reaches session creation metadata", async () => {
    const handler = new Hono<AuthEnv>();
    handler.get("/", (c) => c.json(buildDeviceMeta(c)));
    const fingerprint = crypto.randomUUID();
    const result = await handler.request("/", {
      headers: { "X-Platform": "android", "X-Device-Fingerprint": fingerprint },
    });
    expect(await result.json()).toMatchObject({
      platform: "android",
      installationId: fingerprint,
    });
  });

  test("invalid shared/short fingerprints cannot collapse devices by label", async () => {
    const handler = new Hono<AuthEnv>();
    handler.get("/", (c) => c.json(buildDeviceMeta(c)));
    const result = await handler.request("/", {
      headers: { "X-Platform": "desktop", "X-Device-Fingerprint": "desktop" },
    });
    expect(await result.json()).not.toHaveProperty("installationId");
  });

  test("a client-supplied forwarded header cannot remove Secure on HTTPS", async () => {
    const handler = new Hono<AuthEnv>();
    handler.get("/", (c) => {
      setSessionCookie(c, token);
      return c.json({ ok: true });
    });
    const result = await handler.request("https://app.example.invalid/", {
      headers: { "x-forwarded-proto": "http" },
    });
    expect(result.headers.get("set-cookie")).toContain("Secure");
    expect(result.headers.get("set-cookie")).toContain("HttpOnly");
    expect(result.headers.get("set-cookie")).toContain("SameSite=Lax");
  });
});
