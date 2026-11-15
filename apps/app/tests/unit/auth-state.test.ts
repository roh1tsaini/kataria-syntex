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
  username: null,
  workRole: null,
  role: "staff" as const,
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
    const fetch = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json(
          { devices: [device] },
          {
            headers: {
              "X-User-Role": "staff",
              "X-Permission-Version": "2",
              "X-Work-Role-Version": "0",
            },
          },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({ user: { ...user, permissionVersion: 2 } }),
      );
    await useAuth.getState().refreshDevices();
    expect(useAuth.getState()).toMatchObject({
      user: { role: "staff", permissionVersion: 2 },
      devices: [device],
    });
    expect(fetch).toHaveBeenCalledTimes(2);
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
  test("a reusable-role edit refreshes work access without ending the staff session", async () => {
    const role = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Stock viewer",
      permissions: ["stock.view" as const],
      allWorkPermissions: false,
      version: 1,
    };
    const current = { ...user, workRole: role };
    const updated = {
      ...current,
      workRole: { ...role, permissions: [], version: 2 },
    };
    useAuth.setState({ status: "authed", user: current });
    const fetcher = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json(
          { devices: [device] },
          {
            headers: {
              "X-User-Role": "staff",
              "X-Permission-Version": "1",
              "X-Work-Role-Version": "2",
            },
          },
        ),
      )
      .mockResolvedValueOnce(Response.json({ user: updated }));
    const refreshed = new Promise<void>((resolve) => {
      const unsubscribe = useAuth.subscribe((state) => {
        if (state.user?.workRole?.version === 2) {
          unsubscribe();
          resolve();
        }
      });
    });
    await useAuth.getState().refreshDevices();
    await refreshed;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(useAuth.getState()).toMatchObject({
      status: "authed",
      user: updated,
    });
    expect(clearCache).toHaveBeenCalled();
    expect(readSession()).toEqual({ user: updated });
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
  test("Electron carries changed work-role authority through the IPC response", async () => {
    const role = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Stock viewer",
      permissions: ["stock.view" as const],
      allWorkPermissions: false,
      version: 1,
    };
    const updated = {
      ...user,
      workRole: {
        ...role,
        name: "Receipts",
        permissions: ["receipts.manage" as const],
        version: 2,
      },
    };
    const paths: string[] = [];
    testAdapter({
      host: "electron",
      transport: async (path) => {
        paths.push(path);
        const headers: Record<string, string> =
          path === "/auth/me"
            ? {}
            : {
                "X-User-Role": "staff",
                "X-Permission-Version": "1",
                "X-Work-Role-Version": "2",
              };
        return {
          status: 200,
          body: path === "/auth/me" ? { user: updated } : { devices: [device] },
          headers,
        };
      },
    });
    useAuth.setState({ status: "authed", user: { ...user, workRole: role } });
    const refreshed = new Promise<void>((resolve) => {
      const unsubscribe = useAuth.subscribe((state) => {
        if (state.user?.workRole?.version === 2) {
          unsubscribe();
          resolve();
        }
      });
    });
    await useAuth.getState().refreshDevices();
    await refreshed;
    expect(paths).toEqual(["/auth/devices", "/auth/me"]);
    expect(useAuth.getState()).toMatchObject({
      status: "authed",
      user: updated,
    });
    expect(clearCache).toHaveBeenCalled();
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
  test("the auth client exposes no public staff signup action", () => {
    expect(Object.hasOwn(useAuth.getState(), "signup")).toBe(false);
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
