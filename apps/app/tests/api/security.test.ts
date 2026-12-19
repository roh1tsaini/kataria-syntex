import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION, MIN_APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

afterEach(() => mock.restore());

const headers = { "X-App-Version": APP_VERSION };
const permissionsPolicy =
  "camera=(self), microphone=(), geolocation=(), display-capture=(), payment=(), accelerometer=(), gyroscope=(), magnetometer=(), midi=(), usb=(), serial=(), hid=()";

describe("real Hono API boundary without database credentials", () => {
  test("health is public and does not reveal database or secret details", async () => {
    const response = await app.request("/api/health");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("permissions-policy")).toBe(permissionsPolicy);
    expect(await response.json()).toMatchObject({ ok: true });
  });
  test("static assets carry the same permissions policy on every path", async () => {
    const rules = await Bun.file(
      new URL("../../public/_headers", import.meta.url),
    ).text();
    const globalRule = rules
      .split(/\r?\n\r?\n/)
      .find((rule) => rule.startsWith("/*\n") || rule.startsWith("/*\r\n"));
    expect(globalRule?.split(/\r?\n/)).toContain(
      `  Permissions-Policy: ${permissionsPolicy}`,
    );
    expect(rules.match(/^\s+Permissions-Policy:/gim)).toHaveLength(1);
  });
  test.each([
    ["GET", "/api/companies"],
    ["POST", "/api/companies"],
    ["GET", "/api/parties"],
    ["POST", "/api/parties"],
    ["GET", "/api/qualities"],
    ["POST", "/api/qualities"],
    ["GET", "/api/masters/company"],
    ["POST", "/api/masters/company"],
    ["PUT", "/api/masters/company/record-id"],
    ["GET", "/api/masters/company/record-id/history"],
    ["GET", "/api/recycle-bin"],
    ["POST", "/api/recycle-bin/packing/record-id/restore"],
    ["GET", "/api/auth/me"],
    ["GET", "/api/auth/devices"],
    ["DELETE", "/api/auth/devices/device-id"],
  ])(
    "%s %s rejects unauthenticated access before touching the database",
    async (method, path) => {
      const response = await app.request(path, { method, headers });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );
  test.each([undefined, "0.0", "malformed", "999.99oops"])(
    "stale or malformed build %j receives the live update floor",
    async (version) => {
      const response = await app.request("/api/companies", {
        headers: version ? { "X-App-Version": version } : {},
      });
      expect(response.status).toBe(426);
      expect(await response.json()).toEqual({
        error: "update_required",
        minVersion: MIN_APP_VERSION,
      });
    },
  );
  test.each([
    ["GET", "/api/auth/staff"],
    ["PATCH", "/api/auth/staff/staff-id"],
    ["GET", "/api/auth/staff/staff-id/devices"],
    ["DELETE", "/api/auth/staff/staff-id/devices/device-id"],
    ["POST", "/api/auth/staff/staff-id/reset-access"],
    ["GET", "/api/auth/work-roles"],
    ["POST", "/api/auth/work-roles"],
    ["PATCH", "/api/auth/work-roles/role-id"],
    ["GET", "/api/auth/telegram-admins"],
    ["POST", "/api/auth/telegram-admins"],
    ["DELETE", "/api/auth/telegram-admins/12345"],
    ["GET", "/api/auth/management-events"],
    ["GET", "/api/auth/login/codes"],
    ["GET", "/api/auth/devices"],
    ["DELETE", "/api/auth/devices/device-id"],
    ["POST", "/api/auth/owner/proof/start"],
    ["POST", "/api/auth/owner/proof/verify"],
  ])(
    "authenticated security-admin %s %s below the floor receives 426",
    async (method, path) => {
      const response = await app.request(path, { method });
      expect(response.status).toBe(426);
      expect(await response.json()).toEqual({
        error: "update_required",
        minVersion: MIN_APP_VERSION,
      });
    },
  );
  test.each([
    ["GET", "/api/health", 200],
    ["GET", "/api/auth/config", 200],
    ["GET", "/api/auth/me", 401],
    ["POST", "/api/auth/logout", 401],
    ["POST", "/api/auth/login/start", 400],
    ["POST", "/api/auth/login/claim", 400],
    ["POST", "/api/auth/qr/start", 400],
    ["POST", "/api/auth/qr/status", 400],
  ])(
    "login, health and session-check %s %s stay reachable below the floor",
    async (method, path, expected) => {
      const response = await app.request(path, { method }, {} as Env);
      expect(response.status).toBe(expected);
    },
  );
  test.each([
    ["POST", "/api/auth/staff-login/start"],
    ["POST", "/api/auth/staff-login/claim"],
    ["GET", "/api/auth/staff-login/codes"],
    ["POST", "/api/auth/owner/enrollment/start"],
    ["POST", "/api/auth/owner/enrollment/confirm"],
    ["POST", "/api/auth/owner/prove"],
    ["POST", "/api/auth/owner/totp/verify"],
  ])(
    "retired auth route %s %s is absent (404) on current builds",
    async (method, path) => {
      const response = await app.request(path, { method, headers });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
    },
  );
  test("POST /api/auth/staff is retired: no create handler, middleware still guards the path", async () => {
    // Staff registration is Telegram-only; the /staff middleware still
    // requires auth, so an unauthenticated POST is rejected with 401 and an
    // authenticated one would hit no handler (404).
    const response = await app.request("/api/auth/staff", {
      method: "POST",
      headers,
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });
  test("unknown API paths return JSON rather than the SPA document", async () => {
    const response = await app.request("/api/not-a-route", { headers });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
  test.each(["https://localhost", "https://evil.invalid", "null"])(
    "preflight trusts only the configured Android origin: %s",
    async (origin) => {
      const response = await app.request("/api/packing", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers":
            "authorization,content-type,x-app-version,x-platform,x-operation-id,x-operation-created-at",
        },
      });
      expect(response.status).toBe(204);
      expect(response.headers.get("permissions-policy")).toBe(
        permissionsPolicy,
      );
      expect(response.headers.get("access-control-allow-origin")).toBe(
        origin === "https://localhost" ? origin : null,
      );
      if (origin === "https://localhost") {
        expect(
          response.headers.get("access-control-allow-headers")?.toLowerCase(),
        ).toContain("x-app-version");
        const allowedHeaders = response.headers
          .get("access-control-allow-headers")
          ?.toLowerCase()
          .split(",")
          .map((header) => header.trim());
        expect(allowedHeaders).toEqual(
          expect.arrayContaining(["x-operation-id", "x-operation-created-at"]),
        );
        expect(response.headers.get("access-control-allow-credentials")).toBe(
          "true",
        );
      }
    },
  );
  test.each([
    "/api/auth/login/start",
    "/api/auth/login/claim",
    "/api/auth/qr/start",
    "/api/auth/qr/status",
    "/api/auth/owner/proof/verify",
  ])(
    "malformed JSON on %s is a client error, including for stale builds",
    async (path) => {
      const response = await app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{broken",
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: expect.any(String),
      });
    },
  );
});

describe("auth session revocation and UUID parameter normalization", () => {
  const databaseEnv = {
    DATABASE_URL: "mysql://test:test@database.example.invalid/test",
  } as Env;
  const authHeaders = {
    Authorization: `Bearer ${"A".repeat(43)}`,
    "X-App-Version": APP_VERSION,
  };

  function ownerSessionTransport(totpVerifiedAt?: string | null) {
    const queries: string[] = [];
    const now = new Date();
    const nowIso = now.toISOString();
    const futureIso = new Date(now.getTime() + 86_400_000).toISOString();
    const userId = "00000000-0000-4000-8000-000000000001";
    const cols: Record<string, string | number | null> = {
      ...fixtureWorkRoleRow,
      id: userId,
      user_id: userId,
      name: "Owner",
      username: "owner",
      phone: "+919876543210",
      email: null,
      session_id: "session-1",
      device_id: "device-1",
      device_label: "Desktop",
      device_platform: "web",
      role: "super_admin",
      status: "active",
      permission_version: 1,
      work_role_id: fixtureWorkRoleId,
      session_revoked_at: null,
      device_revoked_at: null,
      revoked_at: null,
      expires_at: futureIso,
      last_seen_at: nowIso,
      totp_verified_at: totpVerifiedAt === undefined ? nowIso : totpVerifiedAt,
      // The session read joins the configured owner setting and compares the
      // stored value with this user in JavaScript.
      key: "super_admin_user_id",
      value: userId,
    };
    const replyFor = (query: string): Response => {
      const select = /^select (.+?) from /i.exec(query)?.[1] ?? "";
      const names = select.split(", ").map((field) => {
        const alias = / as `([^`]+)`$/i.exec(field)?.[1];
        return alias ?? [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field;
      });
      return Response.json(
        {
          rows: [
            names.map((name) => {
              const v = cols[name] ?? null;
              return v === null ? null : String(v);
            }),
          ],
          types: names.map((name) => ({
            name,
            type: typeof cols[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: 0,
        },
        { headers: { "TiDB-Session": "test-session" } },
      );
    };
    const handler = async (_input: RequestInfo | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      queries.push(query);
      if (
        /^select /i.test(query) &&
        !/from `(?:qr_logins|staff_logins)`/i.test(query)
      ) {
        return replyFor(query);
      }
      return Response.json(
        { rows: [], types: [], rowsAffected: 1 },
        { headers: { "TiDB-Session": "test-session" } },
      );
    };
    spyOn(globalThis, "fetch").mockImplementation(
      handler as unknown as typeof fetch,
    );
    return queries;
  }

  test("logout guards session revocation update with revoked_at is null", async () => {
    const queries = ownerSessionTransport();
    const res = await app.request(
      "/api/auth/logout",
      { method: "POST", headers: authHeaders },
      databaseEnv,
    );
    expect(res.status).toBe(200);
    const update = queries.find((q) => /^update `sessions`/i.test(q));
    expect(update).toContain("`revoked_at` is null");
  });

  test("the session read compares the owner setting in JavaScript, not in SQL", async () => {
    // A SQL comparison would run under the table's case-insensitive collation,
    // so a stored id differing only in case could pass for the owner.
    const queries = ownerSessionTransport();
    await app.request(
      "/api/auth/logout",
      { method: "POST", headers: authHeaders },
      databaseEnv,
    );
    const session = queries.find((q) => /from `sessions`/i.test(q)) ?? "";
    expect(session).toContain(
      "left join `app_settings` on `app_settings`.`key` =",
    );
    expect(session).toContain("`app_settings`.`value` from");
    expect(session).not.toContain("`app_settings`.`value` =");
  });

  test("auth UUID routes normalize uppercase UUID parameters to lowercase", async () => {
    const upper = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE";
    const qrQueries = ownerSessionTransport();
    const qrRes = await app.request(
      `/api/auth/qr/info?id=${upper}`,
      { headers: authHeaders },
      databaseEnv,
    );
    expect(qrRes.status).toBe(200);
    expect(await qrRes.json()).toEqual({
      status: "not_found",
      targetName: null,
      deviceLabel: null,
    });
    const qrSelect = qrQueries.find((q) => /from `qr_logins`/i.test(q)) ?? "";
    expect(qrSelect).toContain(upper.toLowerCase());
    expect(qrSelect).not.toContain(upper);

    mock.restore();
    const codeQueries = ownerSessionTransport();
    const codeRes = await app.request(
      `/api/auth/login/codes?cursor=${upper}`,
      { headers: authHeaders },
      databaseEnv,
    );
    expect(codeRes.status).toBe(200);
    expect(await codeRes.json()).toEqual({ codes: [], nextCursor: null });
    const codeSelect =
      codeQueries.find((q) => /from `staff_logins`/i.test(q)) ?? "";
    expect(codeSelect).toContain(upper.toLowerCase());
    expect(codeSelect).not.toContain(upper);
  });

  test("a stale owner proof returns owner_proof_required (403) on sensitive actions", async () => {
    // Six minutes old: past the 5-minute OWNER_PROOF_RECENCY_MS window.
    const staleIso = new Date(Date.now() - 6 * 60_000).toISOString();
    ownerSessionTransport(staleIso);
    const res = await app.request(
      "/api/auth/staff/00000000-0000-4000-8000-000000000002",
      {
        method: "PATCH",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Renamed" }),
      },
      databaseEnv,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_proof_required" });
  });

  test("a missing owner proof returns owner_proof_required (403) on sensitive actions", async () => {
    ownerSessionTransport(null);
    const res = await app.request(
      "/api/auth/staff/00000000-0000-4000-8000-000000000002",
      {
        method: "PATCH",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Renamed" }),
      },
      databaseEnv,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_proof_required" });
  });
});

describe("auth error responses stay neutral", () => {
  const databaseEnv = {
    DATABASE_URL: "mysql://test:test@database.example.invalid/test",
  } as Env;

  test.each([
    ["POST", "/api/auth/login/start", 400],
    ["POST", "/api/auth/login/claim", 400],
    ["POST", "/api/auth/qr/start", 400],
    ["POST", "/api/auth/qr/status", 400],
    ["GET", "/api/auth/me", 401],
    ["POST", "/api/auth/logout", 401],
    ["GET", "/api/auth/staff", 401],
    ["GET", "/api/auth/login/codes", 401],
    ["POST", "/api/auth/owner/proof/start", 401],
    ["POST", "/api/auth/owner/proof/verify", 401],
  ])(
    "%s %s error response names no delivery channel or authenticator",
    async (method, path, expectedStatus) => {
      const response = await app.request(
        path,
        {
          method,
          headers: {
            "X-App-Version": APP_VERSION,
            "Content-Type": "application/json",
          },
          body: method === "GET" ? undefined : "{}",
        },
        databaseEnv,
      );
      expect(response.status).toBe(expectedStatus);
      const body = await response.text();
      expect(body.toLowerCase()).not.toContain("telegram");
      expect(body.toLowerCase()).not.toContain("authenticator");
      expect(body.toLowerCase()).not.toContain("totp");
      expect(body.toLowerCase()).not.toContain("sms");
    },
  );
});
