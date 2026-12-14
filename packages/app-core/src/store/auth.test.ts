import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { configureCore } from "../adapter";
import { useAuth } from "./auth";

const cachedUser = {
  id: "staff-1",
  name: "Staff Member",
  username: null,
  workRole: null,
  phone: null,
  email: null,
  role: "staff" as const,
  permissionVersion: 1,
};

/**
 * A device whose only stored session is the profile above, and, when `cached`
 * is false, a device that has never signed in: that is the cold visit the
 * sign-in page must not label as an ended session.
 */
function configureSessionCache(cached = true) {
  const values = new Map<string, string>(
    cached
      ? [["offline.session.v1", JSON.stringify({ user: cachedUser })]]
      : [],
  );
  const tokenWrites: (string | null)[] = [];
  configureCore({
    host: "web",
    apiBaseUrl: "",
    appVersion: "test",
    storage: {
      get: (key) => values.get(key) ?? null,
      set: (key, value) => values.set(key, value),
      delete: (key) => values.delete(key),
    },
    readToken: async () => null,
    writeToken: async (token) => {
      tokenWrites.push(token);
    },
    onNetworkChange: () => () => undefined,
    printDocument: async () => undefined,
  });
  useAuth.setState({
    status: "loading",
    user: null,
    devices: [],
    endedReason: null,
  });
  return { values, tokenWrites };
}

afterEach(() => mock.restore());

test("bootstrap keeps a cached staff session when the server returns 503", async () => {
  const { values, tokenWrites } = configureSessionCache();
  spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ error: "auth_not_ready" }, { status: 503 }),
  );

  await useAuth.getState().bootstrap();

  expect(useAuth.getState()).toMatchObject({
    status: "authed",
    user: cachedUser,
  });
  expect(values.has("offline.session.v1")).toBe(true);
  expect(tokenWrites).toEqual([]);
});

test("concurrent bootstraps share one request and keep an unchanged profile", async () => {
  configureSessionCache();
  const me = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ user: cachedUser }),
  );

  const first = useAuth.getState().bootstrap();
  const profile = useAuth.getState().user;
  expect(profile).toEqual(cachedUser);
  const second = useAuth.getState().bootstrap();
  expect(second).toBe(first);
  await Promise.all([first, second]);
  expect(me).toHaveBeenCalledTimes(1);
  expect(useAuth.getState().user).toBe(profile);

  const renamed = { ...cachedUser, name: "Updated Name" };
  me.mockResolvedValue(Response.json({ user: renamed }));
  await useAuth.getState().bootstrap();
  expect(useAuth.getState().user).toEqual(renamed);
});

test("bootstrap keeps a cached staff session when the network is offline", async () => {
  const { values, tokenWrites } = configureSessionCache();
  const offlineFetch: typeof fetch = Object.assign(
    async () => {
      throw new Error("offline");
    },
    { preconnect: () => undefined },
  );
  spyOn(globalThis, "fetch").mockImplementation(offlineFetch);

  await useAuth.getState().bootstrap();

  expect(useAuth.getState()).toMatchObject({
    status: "authed",
    user: cachedUser,
  });
  expect(values.has("offline.session.v1")).toBe(true);
  expect(tokenWrites).toEqual([]);
});

test("bootstrap clears a cached session only after an explicit 401", async () => {
  const { values, tokenWrites } = configureSessionCache();
  spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ error: "unauthorized" }, { status: 401 }),
  );

  await useAuth.getState().bootstrap();

  expect(useAuth.getState()).toMatchObject({
    status: "guest",
    user: null,
    devices: [],
    // A cached profile the server has rejected is a session that ended under
    // the user, so the sign-in page can say so instead of looking like a
    // first visit.
    endedReason: "expired",
  });
  expect(values.has("offline.session.v1")).toBe(false);
  expect(tokenWrites).toEqual([null]);
});

test("a cold 401 stays a plain signed-out visit", async () => {
  const { values, tokenWrites } = configureSessionCache(false);
  spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ error: "unauthorized" }, { status: 401 }),
  );

  await useAuth.getState().bootstrap();

  expect(useAuth.getState()).toMatchObject({
    status: "guest",
    user: null,
    endedReason: null,
  });
  expect(values.has("offline.session.v1")).toBe(false);
  expect(tokenWrites).toEqual([null]);
});

test("a 401 on a live session reports the session as expired", async () => {
  const { values, tokenWrites } = configureSessionCache(false);
  useAuth.setState({ status: "authed", user: cachedUser });
  spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ error: "unauthorized" }, { status: 401 }),
  );

  // Any session-scoped call ends the session, not only the bootstrap's own
  // profile read, so a device list refresh is enough.
  await useAuth
    .getState()
    .refreshDevices()
    .catch(() => undefined);

  expect(useAuth.getState()).toMatchObject({
    status: "guest",
    user: null,
    devices: [],
    endedReason: "expired",
  });
  expect(values.has("offline.session.v1")).toBe(false);
  expect(tokenWrites).toEqual([null]);
});

test("an explicit sign-out leaves no ended-session reason", async () => {
  const { values, tokenWrites } = configureSessionCache();
  const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({ user: cachedUser }),
  );

  await useAuth.getState().bootstrap();
  expect(useAuth.getState()).toMatchObject({ status: "authed" });

  fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));
  await useAuth.getState().logout();

  expect(useAuth.getState()).toMatchObject({
    status: "guest",
    user: null,
    devices: [],
    endedReason: null,
  });
  expect(values.has("offline.session.v1")).toBe(false);
  expect(tokenWrites).toEqual([null]);
});
