import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { useAuth, registerDataCache } from "@kataria-syntex/app-core";
import {
  cacheSession,
  readSession,
} from "../../../../packages/app-core/src/offline/core";
import { deferred, testAdapter } from "./adapter";

const user = {
  id: "account-a",
  name: "Test user",
  email: "user@example.invalid",
  phone: null,
  role: "admin" as const,
  permissionVersion: 1,
};
const device = {
  id: "device-a",
  label: "Factory",
  platform: "desktop",
  userAgent: null,
  lastSeenAt: "2026-10-28T12:00:00.000Z",
  isCurrent: false,
};
const clearCache = mock(() => {});
const pairing = {
  code: "ABCD-EFGH-JKMN-PQRS",
  claimSecret: "x".repeat(43),
  ticket: "test-ticket",
  payload: "https://app.example.invalid/login/scan/request",
  expiresAt: new Date(Date.now() + 600000).toISOString(),
};
registerDataCache(clearCache);

beforeEach(() => {
  testAdapter();
  useAuth.setState({ status: "loading", user: null, devices: [] });
  clearCache.mockClear();
});
afterEach(() => {
  mock.restore();
});

describe("account isolation", () => {
  test("legacy cached profiles without a role cannot sign in offline", () => {
    const { adapter } = testAdapter();
    adapter.storage.set(
      "offline.session.v1",
      JSON.stringify({
        user: { id: "old", name: "Old", phone: null, email: null },
      }),
    );
    expect(readSession()).toBeNull();
  });
  test("an unauthorized bootstrap removes the identity, session and account caches", async () => {
    const writeToken = mock(async () => {});
    testAdapter({ writeToken });
    cacheSession({ user });
    useAuth.setState({ devices: [device] });
    spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ error: "unauthorized" }, { status: 401 }),
    );
    await useAuth.getState().bootstrap();
    expect(useAuth.getState()).toMatchObject({
      status: "guest",
      user: null,
      devices: [],
    });
    expect(readSession()).toBeNull();
    expect(clearCache).toHaveBeenCalledTimes(1);
    expect(writeToken).toHaveBeenCalledWith(null);
  });
  test("a delayed bootstrap cannot sign a user back in after logout", async () => {
    const pending = deferred<Response>();
    spyOn(globalThis, "fetch")
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(Response.json({ ok: true }));
    const bootstrap = useAuth.getState().bootstrap();
    await useAuth.getState().logout();
    pending.resolve(Response.json({ user }));
    await bootstrap;
    expect(useAuth.getState()).toMatchObject({ status: "guest", user: null });
    expect(readSession()).toBeNull();
  });
  test("logout clears local identity even when the server and keychain both fail", async () => {
    testAdapter({
      writeToken: async () => {
        throw new Error("keychain unavailable");
      },
    });
    cacheSession({ user });
    useAuth.setState({ status: "authed", user, devices: [device] });
    spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await expect(useAuth.getState().logout()).rejects.toThrow(
      "keychain unavailable",
    );
    expect(useAuth.getState()).toMatchObject({
      status: "guest",
      user: null,
      devices: [],
    });
    expect(readSession()).toBeNull();
    expect(clearCache).toHaveBeenCalledTimes(1);
  });
  test("a delayed devices response cannot restore account data after logout", async () => {
    const pending = deferred<Response>();
    spyOn(globalThis, "fetch")
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(Response.json({ ok: true }));
    useAuth.setState({ status: "authed", user });
    const refresh = useAuth.getState().refreshDevices();
    await useAuth.getState().logout();
    pending.resolve(Response.json({ devices: [device] }));
    await refresh;
    expect(useAuth.getState().devices).toEqual([]);
  });
  test("device results survive their own permission-version update", async () => {
    useAuth.setState({ status: "authed", user });
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        { devices: [device] },
        { headers: { "X-User-Role": "packer", "X-Permission-Version": "2" } },
      ),
    );
    await useAuth.getState().refreshDevices();
    expect(useAuth.getState()).toMatchObject({
      user: { role: "packer", permissionVersion: 2 },
      devices: [device],
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  test("a same-account bootstrap does not discard pending device results", async () => {
    const pending = deferred<Response>();
    useAuth.setState({ status: "authed", user });
    spyOn(globalThis, "fetch")
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(
        Response.json({ user: { ...user, permissionVersion: 2 } }),
      );
    const refresh = useAuth.getState().refreshDevices();
    await useAuth.getState().bootstrap();
    pending.resolve(Response.json({ devices: [device] }));
    await refresh;
    expect(useAuth.getState().devices).toEqual([device]);
  });
  test("device results are discarded as soon as logout starts", async () => {
    const devices = deferred<Response>();
    const logout = deferred<Response>();
    const logoutStarted = deferred<void>();
    useAuth.setState({ status: "authed", user });
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: Parameters<typeof globalThis.fetch>[0]) => {
          if (String(input).endsWith("/auth/logout")) {
            logoutStarted.resolve();
            return logout.promise;
          }
          return devices.promise;
        },
        { preconnect: () => {} },
      ),
    );
    const refresh = useAuth.getState().refreshDevices();
    const signingOut = useAuth.getState().logout();
    await logoutStarted.promise;
    try {
      devices.resolve(Response.json({ devices: [device] }));
      await refresh;
      expect(useAuth.getState().status).toBe("authed");
      expect(useAuth.getState().devices).toEqual([]);
    } finally {
      logout.resolve(Response.json({ ok: true }));
      await signingOut;
    }
  });
  test("a new session for the same account rejects the previous session's device results", async () => {
    const pending = deferred<Response>();
    useAuth.setState({ status: "authed", user });
    spyOn(globalThis, "fetch")
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(
        Response.json({ status: "ok", user, token: "B".repeat(43) }),
      );
    const refresh = useAuth.getState().refreshDevices();
    await useAuth.getState().pollQrLogin(pairing, "123456");
    pending.resolve(Response.json({ devices: [device] }));
    await refresh;
    expect(useAuth.getState().devices).toEqual([]);
  });
  test("signing into another account discards the previous account's devices", async () => {
    useAuth.setState({ status: "authed", user, devices: [device] });
    const next = { ...user, id: "account-b" };
    spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ status: "ok", user: next, token: "B".repeat(43) }),
    );
    expect(
      (await useAuth.getState().pollQrLogin(pairing, "123456")).status,
    ).toBe("ok");
    expect(useAuth.getState()).toMatchObject({
      status: "authed",
      user: next,
      devices: [],
    });
    expect(readSession()).toEqual({ user: next });
    expect(clearCache).toHaveBeenCalledTimes(1);
  });
  test("public enrollment creates a waiting request without a session", async () => {
    spyOn(globalThis, "fetch").mockResolvedValue(Response.json(pairing));
    expect(
      await useAuth
        .getState()
        .signup({ identifier: "+919987654321", name: "Staff" }),
    ).toEqual(pairing);
    expect(useAuth.getState().user).toBeNull();
    expect(readSession()).toBeNull();
  });
  test("cached identity survives a network failure for display", async () => {
    cacheSession({ user });
    spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await useAuth.getState().bootstrap();
    expect(useAuth.getState()).toMatchObject({ status: "authed", user });
  });
  test.each([
    "{broken",
    "null",
    '{"user":{"id":"account-a"}}',
    '{"user":{"id":"account-a","name":123,"email":null,"phone":null}}',
  ])("a corrupt profile cannot become an authenticated identity: %s", (raw) => {
    const { values } = testAdapter();
    values.set("offline.session.v1", raw);
    expect(readSession()).toBeNull();
  });
});
