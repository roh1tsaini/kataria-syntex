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

function configureSessionCache() {
  const values = new Map<string, string>([
    ["offline.session.v1", JSON.stringify({ user: cachedUser })],
  ]);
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
  useAuth.setState({ status: "loading", user: null, devices: [] });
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
  });
  expect(values.has("offline.session.v1")).toBe(false);
  expect(tokenWrites).toEqual([null]);
});
