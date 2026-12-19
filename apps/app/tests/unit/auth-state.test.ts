import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import {
  api,
  invalidateDataCaches,
  registerDataCache,
  useAuth,
} from "@kataria-syntex/app-core";
import {
  cacheSession,
  clearSessionCache,
  readSession,
} from "../../../../packages/app-core/src/offline/core";
import { hasCachedSession } from "@/ui/lib/session-hint";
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
/** A startQrLogin result; pollQrLogin reads its code, claimSecret and ticket. */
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
        name: "Orders",
        permissions: ["orders.manage" as const],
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
    await useAuth.getState().pollQrLogin(pairing);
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
    expect((await useAuth.getState().pollQrLogin(pairing)).status).toBe("ok");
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

/** Lets the token write that a teardown starts fire-and-forget land. */
function flushAsync(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Answers by request path, so one test can hold an answer while another lands. */
function routedFetch(
  route: (path: string) => Promise<Response>,
): typeof globalThis.fetch {
  return Object.assign(
    async (input: Parameters<typeof globalThis.fetch>[0]) =>
      route(new URL(String(input)).pathname),
    { preconnect: () => undefined },
  );
}

/** Holds the first request open until the test resolves its response. */
function heldFetch(
  pending: Promise<Response>,
  started: () => void,
): typeof globalThis.fetch {
  return Object.assign(
    async () => {
      started();
      return pending;
    },
    { preconnect: () => undefined },
  );
}

describe("session lifecycle", () => {
  test("a foreground reconcile during logout cannot resurrect the session", async () => {
    const logout = deferred<Response>();
    const logoutStarted = deferred<void>();
    const me = deferred<Response>();
    const paths: string[] = [];
    useAuth.setState({ status: "authed", user });
    // The foreground check only asks again once its reuse window has elapsed.
    spyOn(Date, "now").mockReturnValue(Date.now() + 120_000);
    spyOn(globalThis, "fetch").mockImplementation(
      routedFetch((path) => {
        paths.push(path);
        if (path.endsWith("/auth/logout")) {
          logoutStarted.resolve();
          return logout.promise;
        }
        return me.promise;
      }),
    );
    const signingOut = useAuth.getState().logout();
    await logoutStarted.promise;
    // The tab comes back while the sign-out request is still in flight.
    const foreground = useAuth.getState().reconcileForeground();
    logout.resolve(Response.json({ ok: true }));
    await signingOut;
    // The pre-logout session answers /auth/me 200 after guest was written.
    me.resolve(Response.json({ user }));
    await foreground;
    expect(paths).toEqual(["/api/auth/logout"]);
    expect(useAuth.getState()).toMatchObject({ status: "guest", user: null });
    expect(readSession()).toBeNull();
  });
  test("a bootstrap that starts during logout cannot sign the user back in", async () => {
    const logout = deferred<Response>();
    const logoutStarted = deferred<void>();
    const me = deferred<Response>();
    useAuth.setState({ status: "authed", user });
    spyOn(globalThis, "fetch").mockImplementation(
      routedFetch((path) => {
        if (path.endsWith("/auth/logout")) {
          logoutStarted.resolve();
          return logout.promise;
        }
        return me.promise;
      }),
    );
    const signingOut = useAuth.getState().logout();
    await logoutStarted.promise;
    const booting = useAuth.getState().bootstrap();
    logout.resolve(Response.json({ ok: true }));
    await signingOut;
    me.resolve(Response.json({ user }));
    await booting;
    expect(useAuth.getState()).toMatchObject({ status: "guest", user: null });
    expect(readSession()).toBeNull();
  });
  test("a second logout joins the sign-out already in flight", async () => {
    const logout = deferred<Response>();
    const logoutStarted = deferred<void>();
    const paths: string[] = [];
    useAuth.setState({ status: "authed", user, devices: [device] });
    spyOn(globalThis, "fetch").mockImplementation(
      routedFetch((path) => {
        paths.push(path);
        logoutStarted.resolve();
        return logout.promise;
      }),
    );
    const first = useAuth.getState().logout();
    const second = useAuth.getState().logout();
    expect(second).toBe(first);
    await logoutStarted.promise;
    logout.resolve(Response.json({ ok: true }));
    await Promise.all([first, second]);
    expect(paths).toEqual(["/api/auth/logout"]);
    expect(useAuth.getState()).toMatchObject({
      status: "guest",
      user: null,
      devices: [],
    });
  });
  test("a 401 from a business route ends the session and drops its caches", async () => {
    const writeToken = mock(async () => {});
    testAdapter({ writeToken });
    cacheSession({ user });
    useAuth.setState({ status: "authed", user, devices: [device] });
    spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ error: "unauthorized" }, { status: 401 }),
    );
    await expect(api("/orders")).rejects.toMatchObject({ status: 401 });
    await flushAsync();
    expect(useAuth.getState()).toMatchObject({
      status: "guest",
      user: null,
      devices: [],
    });
    expect(readSession()).toBeNull();
    expect(clearCache).toHaveBeenCalled();
    expect(writeToken).toHaveBeenCalledWith(null);
  });
  test("Electron reports the same dead session through its IPC transport", async () => {
    testAdapter({
      host: "electron",
      transport: async () => ({
        status: 401,
        body: { error: "unauthorized" },
        headers: {},
      }),
    });
    cacheSession({ user });
    useAuth.setState({ status: "authed", user });
    await expect(api("/orders")).rejects.toMatchObject({ status: 401 });
    expect(useAuth.getState()).toMatchObject({ status: "guest", user: null });
    expect(readSession()).toBeNull();
  });
  test.each(["/auth/devices", "/auth/work-roles"])(
    "a 401 from the session-scoped %s ends the session",
    async (path) => {
      testAdapter();
      useAuth.setState({ status: "authed", user });
      spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ error: "unauthorized" }, { status: 401 }),
      );
      await expect(api(path)).rejects.toMatchObject({ status: 401 });
      expect(useAuth.getState().status).toBe("guest");
    },
  );
  test.each([
    "/auth/login/start",
    "/auth/login/claim",
    "/auth/qr/start",
    "/auth/qr/status",
    "/auth/me",
  ])(
    "a 401 from the login flow %s leaves the live session alone",
    async (path) => {
      testAdapter();
      useAuth.setState({ status: "authed", user, devices: [device] });
      spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ error: "unauthorized" }, { status: 401 }),
      );
      await expect(api(path, { method: "POST" })).rejects.toMatchObject({
        status: 401,
      });
      expect(useAuth.getState()).toMatchObject({
        status: "authed",
        user,
        devices: [device],
      });
      expect(clearCache).not.toHaveBeenCalled();
    },
  );
  test("a 401 from the previous session cannot sign the new one out", async () => {
    const pending = deferred<Response>();
    const started = deferred<void>();
    useAuth.setState({ status: "authed", user });
    spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        heldFetch(pending.promise, () => started.resolve()),
      )
      .mockResolvedValue(
        Response.json({ status: "ok", user, token: "B".repeat(43) }),
      );
    const stale = api("/orders");
    await started.promise;
    await useAuth.getState().pollQrLogin(pairing);
    pending.resolve(Response.json({ error: "unauthorized" }, { status: 401 }));
    await expect(stale).rejects.toMatchObject({ status: 401 });
    expect(useAuth.getState()).toMatchObject({ status: "authed", user });
  });
  test("a 401 from a request in flight when a bootstrap starts still ends the session", async () => {
    const order = deferred<Response>();
    const orderStarted = deferred<void>();
    const me = deferred<Response>();
    const meStarted = deferred<void>();
    const writeToken = mock(async () => {});
    testAdapter({ writeToken });
    cacheSession({ user });
    useAuth.setState({ status: "authed", user, devices: [device] });
    spyOn(globalThis, "fetch").mockImplementation(
      routedFetch((path) => {
        if (path.endsWith("/auth/me")) {
          meStarted.resolve();
          return me.promise;
        }
        orderStarted.resolve();
        return order.promise;
      }),
    );
    const stale = api("/orders");
    await orderStarted.promise;
    // A foreground return reconciles the session while the order is in flight.
    // That moves the bootstrap generation without replacing the session, so the
    // answer below is still about the session this device holds.
    const booting = useAuth.getState().bootstrap();
    await meStarted.promise;
    order.resolve(Response.json({ error: "unauthorized" }, { status: 401 }));
    await expect(stale).rejects.toMatchObject({ status: 401 });
    await flushAsync();
    expect(useAuth.getState()).toMatchObject({
      status: "guest",
      user: null,
      devices: [],
    });
    expect(readSession()).toBeNull();
    expect(writeToken).toHaveBeenCalledWith(null);
    // The reconcile that started later cannot sign the dead session back in.
    me.resolve(Response.json({ user }));
    await booting;
    expect(useAuth.getState()).toMatchObject({ status: "guest", user: null });
    expect(readSession()).toBeNull();
  });
  test("two parallel 401s tear the session down once", async () => {
    const writeToken = mock(async () => {});
    testAdapter({ writeToken });
    cacheSession({ user });
    useAuth.setState({ status: "authed", user, devices: [device] });
    spyOn(globalThis, "fetch").mockImplementation(
      routedFetch(async () =>
        Response.json({ error: "unauthorized" }, { status: 401 }),
      ),
    );
    const [first, second] = await Promise.all([
      api("/orders").catch((error: unknown) => error),
      api("/auth/devices").catch((error: unknown) => error),
    ]);
    expect(first).toMatchObject({ status: 401 });
    expect(second).toMatchObject({ status: 401 });
    await flushAsync();
    expect(useAuth.getState()).toMatchObject({
      status: "guest",
      user: null,
      devices: [],
    });
    expect(readSession()).toBeNull();
    // The second answer belongs to the session the first one already ended.
    expect(writeToken).toHaveBeenCalledTimes(1);
    expect(writeToken).toHaveBeenCalledWith(null);
    expect(clearCache).toHaveBeenCalledTimes(1);
  });
  test("a 401 while the session is still loading leaves the boot alone", async () => {
    const writeToken = mock(async () => {});
    testAdapter({ writeToken });
    cacheSession({ user });
    useAuth.setState({ status: "loading", user: null, devices: [] });
    spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ error: "unauthorized" }, { status: 401 }),
    );
    await expect(api("/orders")).rejects.toMatchObject({ status: 401 });
    await flushAsync();
    // bootstrap() owns the answer while the store is loading, so the 401 only
    // reports itself to its caller.
    expect(useAuth.getState()).toMatchObject({
      status: "loading",
      user: null,
      devices: [],
    });
    expect(readSession()).toEqual({ user });
    expect(writeToken).not.toHaveBeenCalled();
    expect(clearCache).not.toHaveBeenCalled();
  });
  test("a 401 captured before a fresh session was applied is still ignored", async () => {
    const writeToken = mock(async () => {});
    testAdapter({ writeToken });
    const pending = deferred<Response>();
    const started = deferred<void>();
    cacheSession({ user });
    useAuth.setState({ status: "authed", user, devices: [device] });
    spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        heldFetch(pending.promise, () => started.resolve()),
      )
      .mockResolvedValue(
        Response.json({ status: "ok", user, token: "B".repeat(43) }),
      );
    const stale = api("/orders");
    await started.promise;
    await useAuth.getState().pollQrLogin(pairing);
    pending.resolve(Response.json({ error: "unauthorized" }, { status: 401 }));
    await expect(stale).rejects.toMatchObject({ status: 401 });
    await flushAsync();
    // The answer belongs to the session the sign-in replaced, so it must not
    // end the new one or erase its keychain token.
    expect(useAuth.getState()).toMatchObject({ status: "authed", user });
    expect(readSession()).toEqual({ user });
    expect(writeToken).not.toHaveBeenCalledWith(null);
  });
  test("an invalid session payload cannot cancel an in-flight bootstrap", async () => {
    const me = deferred<Response>();
    const started = deferred<void>();
    useAuth.setState({ status: "loading", user: null, devices: [] });
    spyOn(globalThis, "fetch")
      .mockImplementationOnce(heldFetch(me.promise, () => started.resolve()))
      .mockResolvedValue(Response.json({ status: "ok", user, token: "short" }));
    const booting = useAuth.getState().bootstrap();
    await started.promise;
    await expect(useAuth.getState().pollQrLogin(pairing)).rejects.toMatchObject(
      { status: 401 },
    );
    me.resolve(Response.json({ user }));
    await booting;
    expect(useAuth.getState()).toMatchObject({ status: "authed", user });
    expect(readSession()).toEqual({ user });
  });
  test("the boot-time session hint resets when the account caches are wiped", () => {
    testAdapter();
    cacheSession({ user });
    expect(hasCachedSession()).toBe(true);
    clearSessionCache();
    invalidateDataCaches();
    expect(hasCachedSession()).toBe(false);
  });
  test("logout clears the boot-time hint so a guest boots the guest shell", async () => {
    testAdapter();
    cacheSession({ user });
    useAuth.setState({ status: "authed", user });
    expect(hasCachedSession()).toBe(true);
    spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    await useAuth.getState().logout();
    expect(hasCachedSession()).toBe(false);
  });
});

describe("unified sign-in API", () => {
  test("the store carries the unified methods and none of the retired ones", () => {
    const state = useAuth.getState();
    for (const method of [
      "startLogin",
      "claimLogin",
      "listLoginCodes",
      "startOwnerProof",
      "verifyOwnerProof",
      "startQrLogin",
      "getQrLoginInfo",
      "approveQrLogin",
      "pollQrLogin",
    ] as const) {
      expect(typeof state[method], method).toBe("function");
    }
    for (const retired of [
      "startStaffLogin",
      "claimStaffLogin",
      "beginOwnerEnrollment",
      "confirmOwnerEnrollment",
      "proveOwnerLogin",
      "approveQrLoginByCode",
      "approveQrLoginBySuffix",
    ]) {
      expect(Object.hasOwn(state, retired), `${retired} is retired`).toBe(
        false,
      );
    }
  });

  test("startLogin posts the identifier and returns the challenge with its claim secret", async () => {
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        requestId: "req-1",
        expiresAt: "2026-11-05T12:00:00.000Z",
        ticket: "ticket-1",
      }),
    );
    const challenge = await useAuth.getState().startLogin({
      identifier: "owner@example.invalid",
      requestId: "req-1",
      claimSecret: "s".repeat(43),
    });
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(new URL(String(url)).pathname).toBe("/api/auth/login/start");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      identifier: "owner@example.invalid",
      requestId: "req-1",
      claimSecret: "s".repeat(43),
    });
    // The claim secret never leaves the device: the challenge carries it back
    // from the input, not from the server response.
    expect(challenge).toEqual({
      requestId: "req-1",
      expiresAt: "2026-11-05T12:00:00.000Z",
      ticket: "ticket-1",
      claimSecret: "s".repeat(43),
    });
  });

  test("claimLogin exchanges the 8-digit code for a session", async () => {
    const writeToken = mock(async () => {});
    testAdapter({ writeToken });
    const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ user, token: "T".repeat(43) }),
    );
    await useAuth.getState().claimLogin(
      {
        requestId: "req-1",
        expiresAt: "2026-11-05T12:00:00.000Z",
        ticket: "ticket-1",
        claimSecret: "s".repeat(43),
      },
      "12345678",
    );
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(new URL(String(url)).pathname).toBe("/api/auth/login/claim");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      requestId: "req-1",
      claimSecret: "s".repeat(43),
      code: "12345678",
      ticket: "ticket-1",
    });
    expect(useAuth.getState()).toMatchObject({ status: "authed", user });
    expect(writeToken).toHaveBeenCalledWith("T".repeat(43));
    expect(readSession()).toEqual({ user });
  });

  test("listLoginCodes reads the owner's code list with an optional cursor", async () => {
    const handler = () =>
      Promise.resolve(Response.json({ codes: [], nextCursor: null }));
    const fetcher = spyOn(globalThis, "fetch").mockImplementation(
      handler as unknown as typeof fetch,
    );
    await useAuth.getState().listLoginCodes();
    await useAuth.getState().listLoginCodes("cursor-1");
    const paths = fetcher.mock.calls.map(
      (call) =>
        new URL(String(call[0])).pathname + new URL(String(call[0])).search,
    );
    expect(paths).toEqual([
      "/api/auth/login/codes",
      "/api/auth/login/codes?cursor=cursor-1",
    ]);
  });

  test("owner proof start and verify hit the proof routes with neutral payloads", async () => {
    const fetcher = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          expiresAt: "2026-11-05T12:10:00.000Z",
          delivery: "delivered",
        }),
      )
      .mockResolvedValueOnce(Response.json({ ok: true, validForSeconds: 600 }));
    const started = await useAuth.getState().startOwnerProof();
    expect(started).toEqual({
      expiresAt: "2026-11-05T12:10:00.000Z",
      delivery: "delivered",
    });
    const verified = await useAuth.getState().verifyOwnerProof("12345678");
    expect(verified).toEqual({ ok: true, validForSeconds: 600 });
    const [startUrl, startInit] = fetcher.mock.calls[0] ?? [];
    expect(new URL(String(startUrl)).pathname).toBe(
      "/api/auth/owner/proof/start",
    );
    expect(startInit?.method).toBe("POST");
    const [verifyUrl, verifyInit] = fetcher.mock.calls[1] ?? [];
    expect(new URL(String(verifyUrl)).pathname).toBe(
      "/api/auth/owner/proof/verify",
    );
    expect(verifyInit?.method).toBe("POST");
    expect(JSON.parse(String(verifyInit?.body))).toEqual({ code: "12345678" });
  });

  test("the QR flow starts, reads info, approves and polls one generalized request", async () => {
    const fetcher = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json(pairing))
      .mockResolvedValueOnce(
        Response.json({ id: "req-1", name: "Test user", role: "staff" }),
      )
      .mockResolvedValueOnce(
        Response.json({ id: "req-1", name: "Test user", role: "staff" }),
      )
      .mockResolvedValueOnce(
        Response.json({
          grantedTo: "account-a",
          grantedName: "Test user",
          grantedSelf: true,
        }),
      )
      .mockResolvedValueOnce(Response.json({ status: "pending" }));

    const started = await useAuth.getState().startQrLogin({
      identifier: "owner@example.invalid",
    });
    expect(started).toEqual(pairing);
    const [startUrl, startInit] = fetcher.mock.calls[0] ?? [];
    expect(new URL(String(startUrl)).pathname).toBe("/api/auth/qr/start");
    expect(JSON.parse(String(startInit?.body))).toEqual({
      identifier: "owner@example.invalid",
    });

    await useAuth.getState().getQrLoginInfo({ id: "req-1" });
    await useAuth.getState().getQrLoginInfo({ code: pairing.code });
    const infoUrls = fetcher.mock.calls
      .slice(1, 3)
      .map((call) => String(call[0]));
    expect(infoUrls[0]).toContain("/api/auth/qr/info?id=req-1");
    expect(infoUrls[1]).toContain(
      `/api/auth/qr/info?code=${encodeURIComponent(pairing.code)}`,
    );

    const approved = await useAuth.getState().approveQrLogin({
      id: "req-1",
      suffix: "PQRS",
    });
    expect(approved).toEqual({
      grantedTo: "account-a",
      grantedName: "Test user",
      grantedSelf: true,
    });
    const [approveUrl, approveInit] = fetcher.mock.calls[3] ?? [];
    expect(new URL(String(approveUrl)).pathname).toBe("/api/auth/qr/approve");
    expect(JSON.parse(String(approveInit?.body))).toEqual({
      id: "req-1",
      suffix: "PQRS",
    });

    const polled = await useAuth.getState().pollQrLogin(pairing);
    expect(polled).toEqual({ status: "pending" });
    const [pollUrl, pollInit] = fetcher.mock.calls[4] ?? [];
    expect(new URL(String(pollUrl)).pathname).toBe("/api/auth/qr/status");
    expect(pollInit?.method).toBe("POST");
    // The claim secret rides in the body, never the query string.
    expect(String(pollUrl)).not.toContain("claimSecret");
    expect(JSON.parse(String(pollInit?.body))).toEqual({
      code: pairing.code,
      claimSecret: pairing.claimSecret,
      ticket: pairing.ticket,
    });
    // A pending poll applies no session.
    expect(useAuth.getState().status).not.toBe("authed");
  });
});
