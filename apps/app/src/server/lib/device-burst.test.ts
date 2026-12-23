import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Hono } from "hono";
import type { Env } from "../env";
import { requireAuth, type AuthVariables } from "../auth/session";
import {
  DEVICE_BURST_ALERT_WINDOW_MS,
  DEVICE_BURST_LIMIT,
  DEVICE_BURST_WINDOW_MS,
  alertDeviceBurst,
  burstAlertText,
  consumeDeviceBurst,
  isBurstExempt,
  type OwnerMessageSender,
} from "./device-burst";

type AuthRowOptions = {
  deviceId: string;
  lastSeenAt?: string;
  status?: string;
  authVersion?: number;
  sessionRevokedAt?: string | null;
  deviceRevokedAt?: string | null;
  expiresAt?: string | null;
  ownerSettingValue?: string | null;
};

function authResponse(options: AuthRowOptions): Response {
  const now = Date.now();
  const values = [
    "user-1",
    "Owner",
    "+919876543210",
    null,
    options.status ?? "active",
    String(options.authVersion ?? 1),
    new Date(now - 86_400_000).toISOString(),
    "session-1",
    options.deviceId,
    "Browser",
    "web",
    options.sessionRevokedAt ?? null,
    options.deviceRevokedAt ?? null,
    options.expiresAt === undefined ? null : options.expiresAt,
    options.lastSeenAt ?? new Date(now).toISOString(),
    options.ownerSettingValue ?? null,
  ];
  const types = [
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "INT",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
  ];
  return Response.json(
    {
      rows: [values],
      types: types.map((type, index) => ({
        name: `column_${index}`,
        type,
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "burst-test" } },
  );
}

function okUpdate(): Response {
  return Response.json(
    { rows: [], types: [], rowsAffected: 1 },
    { headers: { "TiDB-Session": "burst-test" } },
  );
}

function transport(responses: Response[]) {
  const queries: string[] = [];
  const fakeFetch: typeof fetch = Object.assign(
    async (
      _input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ) => {
      const raw = init?.body;
      const body: unknown = JSON.parse(typeof raw === "string" ? raw : "{}");
      const query =
        typeof body === "object" &&
        body !== null &&
        "query" in body &&
        typeof body.query === "string"
          ? body.query
          : "";
      queries.push(query);
      const next = responses[queries.length - 1];
      if (!next) throw new Error(`unexpected query: ${query}`);
      return next;
    },
    { preconnect: () => undefined },
  );
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(fakeFetch);
  return { queries, fetchSpy };
}

function executionContext() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(promise);
    },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  return { ctx, pending };
}

function authenticatedApp() {
  let calls = 0;
  const app = new Hono<{ Bindings: Env; Variables: AuthVariables }>();
  app.get("/api/probe", requireAuth, (c) => {
    calls++;
    return c.json({ ok: true });
  });
  app.post("/api/auth/logout", requireAuth, (c) => {
    calls++;
    return c.json({ ok: true });
  });
  return { app, calls: () => calls };
}

const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;
const headers = { Authorization: `Bearer ${"A".repeat(43)}` };

let sequence = 0;
function deviceId(label: string): string {
  sequence++;
  return `burst-${label}-${sequence}`;
}

function exhaust(deviceIdValue: string, now = Date.now()): void {
  for (let index = 0; index < DEVICE_BURST_LIMIT; index++)
    expect(consumeDeviceBurst(deviceIdValue, now).allowed).toBe(true);
  expect(consumeDeviceBurst(deviceIdValue, now).allowed).toBe(false);
}

afterEach(() => mock.restore());

describe("authenticated device burst shield", () => {
  test("allows the documented minute budget and bounds the retry delay", () => {
    const id = deviceId("limit");
    const at = 1_000_000;
    for (let index = 0; index < DEVICE_BURST_LIMIT; index++)
      expect(consumeDeviceBurst(id, at)).toEqual({ allowed: true });
    expect(consumeDeviceBurst(id, at)).toEqual({
      allowed: false,
      retryAfterSeconds: 60,
    });
  });

  test("throttles only the device that burst", () => {
    const at = 1_000_000;
    const throttled = deviceId("isolated-a");
    const other = deviceId("isolated-b");
    exhaust(throttled, at);
    expect(consumeDeviceBurst(other, at).allowed).toBe(true);
  });

  test("the minute window expires without any session change", () => {
    const id = deviceId("expiry");
    const at = 1_000_000;
    exhaust(id, at);
    expect(
      consumeDeviceBurst(id, at + DEVICE_BURST_WINDOW_MS - 1).allowed,
    ).toBe(false);
    expect(consumeDeviceBurst(id, at + DEVICE_BURST_WINDOW_MS).allowed).toBe(
      true,
    );
  });

  test("sign-out is exempt while other authenticated requests are not", () => {
    expect(isBurstExempt("POST", "/api/auth/logout")).toBe(true);
    expect(isBurstExempt("post", "/api/auth/logout")).toBe(true);
    expect(isBurstExempt("GET", "/api/auth/logout")).toBe(false);
    expect(isBurstExempt("POST", "/api/auth/me")).toBe(false);
    expect(isBurstExempt("POST", "/api/challans")).toBe(false);
  });

  test("groups one alert per device per fifteen minutes", async () => {
    const sent: string[] = [];
    const send: OwnerMessageSender = async (_env, text) => {
      sent.push(text);
      return true;
    };
    const id = deviceId("alert-group");
    const other = deviceId("alert-other");
    const at = 1_000_000;
    expect(await alertDeviceBurst(env, id, at, send)).toBe(true);
    expect(await alertDeviceBurst(env, id, at + 1, send)).toBe(false);
    expect(
      await alertDeviceBurst(
        env,
        id,
        at + DEVICE_BURST_ALERT_WINDOW_MS - 1,
        send,
      ),
    ).toBe(false);
    expect(sent).toHaveLength(1);
    expect(
      await alertDeviceBurst(env, id, at + DEVICE_BURST_ALERT_WINDOW_MS, send),
    ).toBe(true);
    expect(sent).toHaveLength(2);
    expect(await alertDeviceBurst(env, other, at, send)).toBe(true);
    expect(sent).toHaveLength(3);
  });

  test("alert text carries no raw device or request content", () => {
    const id = "private-device-<script>\nsecret";
    const text = burstAlertText(id);
    expect(text).toContain(String(DEVICE_BURST_LIMIT));
    expect(text).not.toContain(id);
    expect(text).not.toContain("<");
    expect(text).not.toContain("secret");
    expect(text.split("\n")).toHaveLength(5);
  });

  test("a failed alert is discarded and still consumes its grouping slot", async () => {
    const id = deviceId("alert-fail");
    const at = 1_000_000;
    expect(
      await alertDeviceBurst(env, id, at, async () => {
        throw new Error("provider down");
      }),
    ).toBe(false);
    let calls = 0;
    expect(
      await alertDeviceBurst(env, id, at + 1, async () => {
        calls++;
        return true;
      }),
    ).toBe(false);
    expect(calls).toBe(0);
  });
});

describe("requireAuth burst integration", () => {
  test("a rejected burst writes nothing, keeps only X-Auth-Version and returns 429", async () => {
    const id = deviceId("reject");
    exhaust(id);
    const { app, calls } = authenticatedApp();
    const { queries } = transport([
      authResponse({
        deviceId: id,
        lastSeenAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      }),
    ]);
    const { ctx, pending } = executionContext();
    spyOn(console, "error").mockImplementation(() => undefined);
    const response = await app.request("/api/probe", { headers }, env, ctx);
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "rate_limited" });
    expect(response.headers.get("retry-after")).toBe("60");
    expect(response.headers.get("x-auth-version")).toBe("1");
    expect(response.headers.get("x-user-role")).toBeNull();
    expect(response.headers.get("x-permission-version")).toBeNull();
    expect(response.headers.get("x-work-role-version")).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(calls()).toBe(0);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select /i);
    expect(
      queries.some((query) => /^(update|insert|delete)/i.test(query)),
    ).toBe(false);
    expect(pending).toHaveLength(1);
    expect(await pending[0]).toBe(false);
  });

  test("sign-out still runs during a burst", async () => {
    const id = deviceId("logout");
    exhaust(id);
    const { app, calls } = authenticatedApp();
    const { queries } = transport([
      authResponse({
        deviceId: id,
        lastSeenAt: new Date().toISOString(),
      }),
    ]);
    const { ctx, pending } = executionContext();
    const response = await app.request(
      "/api/auth/logout",
      { method: "POST", headers },
      env,
      ctx,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(calls()).toBe(1);
    expect(queries).toHaveLength(1);
    expect(pending).toHaveLength(0);
  });

  test("normal authenticated use updates device presence without renewing a session", async () => {
    const id = deviceId("presence");
    const { app, calls } = authenticatedApp();
    const { queries } = transport([
      authResponse({
        deviceId: id,
        lastSeenAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      }),
      okUpdate(),
    ]);
    const { ctx, pending } = executionContext();
    const response = await app.request("/api/probe", { headers }, env, ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get("x-auth-version")).toBe("1");
    expect(calls()).toBe(1);
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(queries).toHaveLength(2);
    expect(queries[1]).toMatch(/^update `devices`/i);
    expect(queries[1]).toContain("`revoked_at` is null");
  });

  test("a failed presence write does not fail the authenticated request", async () => {
    const id = deviceId("presence-fail");
    const { app, calls } = authenticatedApp();
    const queries: string[] = [];
    const fakeFetch: typeof fetch = Object.assign(
      async (
        _input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        const raw = init?.body;
        const body: unknown = JSON.parse(typeof raw === "string" ? raw : "{}");
        const query =
          typeof body === "object" &&
          body !== null &&
          "query" in body &&
          typeof body.query === "string"
            ? body.query
            : "";
        queries.push(query);
        if (/^select /i.test(query))
          return authResponse({
            deviceId: id,
            lastSeenAt: new Date(Date.now() - 10 * 60_000).toISOString(),
          });
        throw new Error("database unavailable");
      },
      { preconnect: () => undefined },
    );
    spyOn(globalThis, "fetch").mockImplementation(fakeFetch);
    const { ctx, pending } = executionContext();
    const response = await app.request("/api/probe", { headers }, env, ctx);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(calls()).toBe(1);
    expect(pending).toHaveLength(1);
    await expect(Promise.all(pending)).resolves.toEqual([undefined]);
    expect(queries.filter((query) => /^update /i.test(query))).toHaveLength(1);
  });

  test("persistent sessions without an expiry stay authenticated for any active user", async () => {
    const id = deviceId("persistent");
    const { app } = authenticatedApp();
    const { queries } = transport([
      authResponse({
        deviceId: id,
        expiresAt: null,
        lastSeenAt: new Date(Date.now() - 10 * 60_000).toISOString(),
      }),
      okUpdate(),
    ]);
    const { ctx, pending } = executionContext();
    const response = await app.request("/api/probe", { headers }, env, ctx);

    expect(response.status).toBe(200);
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(queries).toHaveLength(2);
    expect(queries[1]).toMatch(/^update `devices`/i);
  });

  test.each([
    { status: "disabled" },
    { sessionRevokedAt: new Date().toISOString() },
    { deviceRevokedAt: new Date().toISOString() },
    { expiresAt: new Date(Date.now() - 1_000).toISOString() },
  ])(
    "token remains rejected for revoked, disabled or expired state %j",
    async (state) => {
      const { app } = authenticatedApp();
      const { queries } = transport([
        authResponse({
          deviceId: deviceId("rejected"),
          ...state,
        }),
      ]);
      const { ctx } = executionContext();
      const response = await app.request("/api/probe", { headers }, env, ctx);

      expect(response.status).toBe(401);
      expect(queries).toHaveLength(1);
    },
  );
});
