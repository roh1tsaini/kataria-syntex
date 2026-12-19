import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  api,
  ApiError,
  friendlyError,
  setUpdateRequiredHandler,
  type Host,
  type PlatformAdapter,
} from "@kataria-syntex/app-core";
import {
  DEVICE_LABELS,
  type StockOperationReference,
} from "@kataria-syntex/shared";
import { core } from "../../../../packages/app-core/src/adapter";
import {
  probeServer,
  setOnline,
  useSync,
} from "../../../../packages/app-core/src/offline/sync-state";
import { configureWebCore } from "../../src/main/lib/platform";
import { testAdapter } from "./adapter";

const operation: StockOperationReference = {
  id: "b146e1e0-d7cb-4ee4-bd2c-139d5826a7b4",
  createdAt: "2026-10-30T12:34:56.789Z",
};

function configureShell(host: Host, transport?: PlatformAdapter["transport"]) {
  const { storage } = core();
  const originalUrl = process.env.VITE_API_URL;
  const globals = {
    window: {
      ...(host === "electron" ? { desktop: { api: transport } } : {}),
      ...(host === "android"
        ? {
            Capacitor: {
              isNativePlatform: () => true,
              getPlatform: () => "android",
            },
          }
        : {}),
    },
    document: { documentElement: { dataset: {} } },
  };
  const originals = Object.entries(globals).map(([key, value]) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    return { key, original };
  });
  process.env.VITE_API_URL = "https://app.example.invalid";
  try {
    configureWebCore("0.69");
  } finally {
    for (const { key, original } of originals) {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    }
    if (originalUrl === undefined) delete process.env.VITE_API_URL;
    else process.env.VITE_API_URL = originalUrl;
  }
  const adapter = core();
  adapter.storage = storage;
  return adapter;
}

beforeEach(() => {
  testAdapter();
  setOnline(true);
});
afterEach(() => {
  mock.restore();
  setUpdateRequiredHandler(() => {});
});

describe("shell API transport", () => {
  test.each(["web", "android"] as const)(
    "%s sends its version and the correct credentials policy",
    async (host) => {
      const readToken = spyOn(
        configureShell(host),
        "readToken",
      ).mockResolvedValue("private-token");
      const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ ok: true }),
      );
      expect(
        await api("/packing", { method: "POST", body: { netKg: 1.125 } }),
      ).toEqual({ ok: true });
      const [url, init] = fetcher.mock.calls[0] ?? [];
      expect(url).toBe("https://app.example.invalid/api/packing");
      expect(init?.credentials).toBe(host === "web" ? "include" : "omit");
      const headers = new Headers(init?.headers);
      expect(headers.get("X-App-Version")).toBe("0.69");
      expect(headers.get("X-Platform")).toBe(host);
      expect(headers.get("X-Device-Label")).toBe(
        host === "android" ? DEVICE_LABELS.android : null,
      );
      expect(headers.get("Authorization")).toBe(
        host === "android" ? "Bearer private-token" : null,
      );
      expect(readToken).toHaveBeenCalledTimes(host === "android" ? 1 : 0);
      expect(headers.get("Content-Type")).toBe("application/json");
      expect(init?.body).toBe('{"netKg":1.125}');
    },
  );
  test("browser fingerprint is stable across requests", async () => {
    configureShell("web");
    const fetcher = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    await api("/auth/me");
    await api("/auth/me");
    const first = new Headers(fetcher.mock.calls[0]?.[1]?.headers);
    const second = new Headers(fetcher.mock.calls[1]?.[1]?.headers);
    expect(first.get("X-Device-Fingerprint")).toBeTruthy();
    expect(second.get("X-Device-Fingerprint")).toBe(
      first.get("X-Device-Fingerprint"),
    );
  });
  test("Android sends no authorization header when signed out", async () => {
    spyOn(configureShell("android"), "readToken").mockResolvedValue(null);
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true }),
    );
    await api("/auth/me");
    const headers = new Headers(fetcher.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Authorization")).toBeNull();
  });
  test("denied fingerprint storage does not prevent a request", async () => {
    testAdapter({
      storage: {
        get: () => {
          throw new Error("denied");
        },
        set: () => {},
        delete: () => {},
      },
    });
    spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    expect(await api("/health")).toEqual({ ok: true });
  });
  test("Electron uses IPC without reading a token or calling fetch", async () => {
    const fetcher = spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("unexpected fetch"),
    );
    const transport = mock<NonNullable<PlatformAdapter["transport"]>>(
      async () => ({ status: 201, body: { saved: true }, headers: {} }),
    );
    const readToken = spyOn(
      configureShell("electron", transport),
      "readToken",
    ).mockResolvedValue("private-token");
    expect(
      await api("/packing", {
        method: "POST",
        body: { netKg: 1 },
        timeoutMs: 2000,
      }),
    ).toEqual({ saved: true });
    expect(transport).toHaveBeenCalledWith(
      "/packing",
      expect.objectContaining({
        method: "POST",
        body: '{"netKg":1}',
        timeoutMs: 2000,
        headers: expect.objectContaining({
          "X-Platform": "desktop",
          "X-Device-Label": DEVICE_LABELS.desktop,
        }),
      }),
    );
    const headers = transport.mock.calls[0]?.[1]?.headers;
    expect(new Headers(headers).get("Authorization")).toBeNull();
    expect(readToken).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
  for (const host of ["web", "electron"] as const) {
    test.each([200, 204, 400, 401, 429, 500, 502])(
      `${host} classifies status %i consistently`,
      async (status) => {
        const body = status >= 400 ? { error: "test_error" } : { saved: true };
        if (host === "electron")
          testAdapter({
            host,
            transport: async () => ({ status, body, headers: {} }),
          });
        else
          spyOn(globalThis, "fetch").mockResolvedValue(
            status === 204
              ? new Response(null, { status })
              : Response.json(body, { status }),
          );
        if (status >= 400)
          await expect(api("/test")).rejects.toMatchObject({
            status,
            code: "test_error",
          });
        else
          expect(await api("/test")).toEqual(status === 204 ? undefined : body);
      },
    );
    test(`${host} does not accept a missing successful response as a saved record`, async () => {
      if (host === "electron")
        testAdapter({
          host,
          transport: async () => ({
            status: 200,
            body: undefined,
            headers: {},
          }),
        });
      else
        spyOn(globalThis, "fetch").mockResolvedValue(
          new Response("<html>Captive portal</html>"),
        );
      await expect(api("/test")).rejects.toMatchObject({
        code: "network_error",
      });
    });
    test(`${host} normalizes transport rejection`, async () => {
      if (host === "electron")
        testAdapter({
          host,
          transport: async () => {
            throw new Error("IPC lost");
          },
        });
      else
        spyOn(globalThis, "fetch").mockRejectedValue(
          new TypeError("connection reset"),
        );
      await expect(api("/test")).rejects.toMatchObject({
        status: 0,
        code: "network_error",
      });
    });
    test(`${host} raises only a valid update floor`, async () => {
      const handler = mock(() => {});
      setUpdateRequiredHandler(handler);
      for (const minVersion of ["0.0", "broken", "0.32oops", "0.70"]) {
        const body = { error: "update_required", minVersion };
        if (host === "electron")
          testAdapter({
            host,
            transport: async () => ({ status: 426, body, headers: {} }),
          });
        else
          spyOn(globalThis, "fetch").mockResolvedValue(
            Response.json(body, { status: 426 }),
          );
        await expect(api("/test")).rejects.toBeInstanceOf(ApiError);
      }
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith("0.70");
    });
  }
});

describe("stock operation reference transport", () => {
  async function expectInvalidBeforeSideEffects(
    host: "web" | "electron",
    request: () => Promise<unknown>,
  ): Promise<void> {
    const readToken = mock(async () => "private-token");
    const requestHeaders = mock(async () => ({}));
    const storage = {
      get: mock(() => null),
      set: mock((_key: string, _value: string) => {}),
      delete: mock((_key: string) => {}),
    };
    const transport = mock(
      async (_path: string, _init: { headers: Record<string, string> }) => ({
        status: 201,
        body: { ok: true },
        headers: {},
      }),
    );
    testAdapter({
      host,
      ...(host === "electron" ? { transport } : {}),
      readToken,
      requestHeaders,
      storage,
    });
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true }),
    );
    await expect(request()).rejects.toMatchObject({
      status: 400,
      code: "invalid_request",
    });
    expect(transport).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(readToken).not.toHaveBeenCalled();
    expect(requestHeaders).not.toHaveBeenCalled();
    expect(storage.get).not.toHaveBeenCalled();
    expect(storage.set).not.toHaveBeenCalled();
  }

  test.each(["web", "android"] as const)(
    "%s sends the caller's reference on a write",
    async (host) => {
      spyOn(configureShell(host), "readToken").mockResolvedValue(
        "private-token",
      );
      const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ ok: true }),
      );
      const body = { netKg: 1.125 };
      expect(
        await api("/packing", { method: "POST", body, operation }),
      ).toEqual({ ok: true });
      expect(fetcher).toHaveBeenCalledTimes(1);
      const [url, init] = fetcher.mock.calls[0] ?? [];
      expect(url).toBe("https://app.example.invalid/api/packing");
      const headers = new Headers(init?.headers);
      expect(headers.get("X-Operation-Id")).toBe(operation.id);
      expect(headers.get("X-Operation-Created-At")).toBe(operation.createdAt);
      expect(headers.get("X-App-Version")).toBe("0.69");
      expect(headers.get("X-Platform")).toBe(host);
      expect(headers.get("Authorization")).toBe(
        host === "android" ? "Bearer private-token" : null,
      );
      expect(headers.get("Content-Type")).toBe("application/json");
      expect(init?.body).toBe('{"netKg":1.125}');
    },
  );

  test("Electron IPC sends the caller's reference on a write", async () => {
    const transport = mock(
      async (_path: string, _init: { headers: Record<string, string> }) => ({
        status: 201,
        body: { saved: true },
        headers: {},
      }),
    );
    const readToken = spyOn(
      configureShell("electron", transport),
      "readToken",
    ).mockResolvedValue("private-token");
    const fetcher = spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("unexpected fetch"),
    );
    expect(
      await api("/packing", {
        method: "POST",
        body: { netKg: 1 },
        timeoutMs: 2000,
        operation,
      }),
    ).toEqual({ saved: true });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(
      "/packing",
      expect.objectContaining({
        method: "POST",
        body: '{"netKg":1}',
        timeoutMs: 2000,
        headers: expect.objectContaining({
          "X-Operation-Id": operation.id,
          "X-Operation-Created-At": operation.createdAt,
          "X-Platform": "desktop",
        }),
      }),
    );
    expect(readToken).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  test.each(["POST", "PUT", "PATCH", "DELETE"] as const)(
    "accepts operation metadata on %s",
    async (method) => {
      const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ ok: true }),
      );
      await api("/test", { method, operation });
      const headers = new Headers(fetcher.mock.calls[0]?.[1]?.headers);
      expect(headers.get("X-Operation-Id")).toBe(operation.id);
      expect(headers.get("X-Operation-Created-At")).toBe(operation.createdAt);
    },
  );

  test("reads and writes without a reference carry no operation headers", async () => {
    const fetcher = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    await api("/health");
    await api("/packing", { method: "POST", body: { netKg: 1 } });
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const call of fetcher.mock.calls) {
      const headers = new Headers(call[1]?.headers);
      expect(headers.get("X-Operation-Id")).toBeNull();
      expect(headers.get("X-Operation-Created-At")).toBeNull();
    }
  });

  test("Electron sends no operation headers without a reference", async () => {
    const transport = mock(
      async (_path: string, _init: { headers: Record<string, string> }) => ({
        status: 200,
        body: { ok: true },
        headers: {},
      }),
    );
    testAdapter({ host: "electron", transport });
    await api("/health");
    await api("/packing", { method: "POST", body: { netKg: 1 } });
    expect(transport).toHaveBeenCalledTimes(2);
    for (const call of transport.mock.calls) {
      const headers = new Headers(call[1].headers);
      expect(headers.get("X-Operation-Id")).toBeNull();
      expect(headers.get("X-Operation-Created-At")).toBeNull();
    }
  });

  const invalidReferences: Array<{ name: string; value: unknown }> = [
    {
      name: "a partial reference missing createdAt",
      value: { id: operation.id },
    },
    {
      name: "a partial reference missing id",
      value: { createdAt: operation.createdAt },
    },
    {
      name: "an uppercase id",
      value: { ...operation, id: operation.id.toUpperCase() },
    },
    { name: "a malformed id", value: { ...operation, id: "not-a-uuid" } },
    {
      name: "a noncanonical id",
      value: { ...operation, id: operation.id.replace(/-/g, "") },
    },
    {
      name: "a timestamp without milliseconds",
      value: { ...operation, createdAt: "2026-10-30T12:34:56Z" },
    },
    {
      name: "a timestamp with an offset",
      value: { ...operation, createdAt: "2026-10-30T18:04:56.789+05:30" },
    },
    {
      name: "an extra property",
      value: { ...operation, scope: "packing.create" },
    },
  ];

  const invalidTransportCases = invalidReferences.flatMap(({ name, value }) =>
    (["web", "electron"] as const).map((host) => ({ name, value, host })),
  );

  test.each(invalidTransportCases)(
    "$host rejects $name before transport, token or storage access",
    async ({ host, value }) => {
      await expectInvalidBeforeSideEffects(host, () =>
        api("/packing", {
          method: "POST",
          operation: value as StockOperationReference,
        }),
      );
    },
  );

  test.each(["web", "electron"] as const)(
    "%s rejects operation metadata on a read before transport",
    async (host) => {
      await expectInvalidBeforeSideEffects(host, () =>
        api("/health", { operation }),
      );
    },
  );

  test("a rejected transport sends once and preserves the caller's reference", async () => {
    const reference: StockOperationReference = Object.freeze({ ...operation });
    const snapshot = { ...reference };
    const transport = mock(
      async (_path: string, init: { headers: Record<string, string> }) => {
        expect(init.headers["X-Operation-Id"]).toBe(reference.id);
        expect(init.headers["X-Operation-Created-At"]).toBe(
          reference.createdAt,
        );
        throw new Error("IPC lost");
      },
    );
    testAdapter({ host: "electron", transport });
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true }),
    );
    await expect(
      api("/packing", {
        method: "PATCH",
        body: { netKg: 2 },
        operation: reference,
      }),
    ).rejects.toMatchObject({ status: 0, code: "network_error" });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(reference).toEqual(snapshot);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("reachability", () => {
  test.each([400, 401, 429, 500, 502, 504])(
    "a JSON API error %i still establishes server reachability",
    async (status) => {
      spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ error: "invalid_request" }, { status }),
      );
      expect(await probeServer()).toBe(true);
      expect(useSync.getState().online).toBe(true);
    },
  );
  test("an unreachable server blocks work and a successful probe recovers", async () => {
    const fetcher = spyOn(globalThis, "fetch").mockRejectedValue(
      new TypeError("offline"),
    );
    expect(await probeServer()).toBe(false);
    expect(useSync.getState().online).toBe(false);
    fetcher.mockResolvedValue(Response.json({ ok: true }));
    expect(await probeServer()).toBe(true);
    expect(useSync.getState().online).toBe(true);
  });
  test.each([502, 504])(
    "an upstream proxy error %i is unreachable",
    async (status) => {
      spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("upstream unavailable", { status }),
      );
      expect(await probeServer()).toBe(false);
    },
  );
});

describe("neutral auth error copy", () => {
  test("owner_proof_required reads as a neutral code prompt", () => {
    expect(friendlyError(new ApiError(403, "owner_proof_required"))).toBe(
      "Enter the code to continue.",
    );
  });
  test("the retired totp code falls back and no message names a delivery channel", () => {
    // recent_totp_required left the API code union: it can no longer reach a
    // message of its own, and no copy names an authenticator app or Telegram.
    expect(friendlyError(new ApiError(403, "recent_totp_required"))).toBe(
      "Something went wrong. Try again.",
    );
    const source = readFileSync(
      join(import.meta.dirname, "../../../../packages/app-core/src/errors.ts"),
      "utf8",
    );
    expect(source).not.toContain("recent_totp_required");
    expect(source).not.toMatch(/authenticator|telegram/i);
  });
});
