import { describe, expect, test } from "bun:test";
import { NO_ACCESS, type StaffAccess } from "@kataria-syntex/shared/access";
import type { HistoryPage } from "@kataria-syntex/shared/history";
import type { ManagedUser } from "@kataria-syntex/shared/users";
import { createDevInstance } from "../../scripts/dev-mode/api";
import { createSampleApi, createSampleInstance } from "../fixtures/sample-api";

type Api = ReturnType<typeof createSampleApi>;

const send = (api: Api, path: string, method: string, body?: object) =>
  api.request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });

const person = {
  name: "Ravi",
  phone: "98765 43210",
  email: null,
  role: "staff",
  access: { ...NO_ACCESS, orders: "view" },
};

async function history(api: Api, query = "") {
  const response = await api.request(`/api/history${query}`);
  return (await response.json()) as HistoryPage;
}

describe("Dev mode users", () => {
  test("starts with nobody but the developer's own account", async () => {
    const api = createDevInstance().app;
    const me = (await (await api.request("/api/auth/me")).json()) as {
      user: { role: string };
    };
    expect(me.user.role).toBe("developer");
    expect(await (await api.request("/api/users")).json()).toEqual({
      users: [],
    });
    expect((await history(api)).items).toEqual([]);
  });

  test("adds, edits, blocks and creates a code, each in History", async () => {
    const api = createDevInstance().app;
    const added = await send(api, "/api/users", "POST", person);
    expect(added.status).toBe(200);
    const { user } = (await added.json()) as { user: ManagedUser };
    expect(user).toMatchObject({
      phone: "+919876543210",
      status: "active",
      lastSeenAt: null,
    });
    // The same number cannot belong to two people.
    expect(
      await (await send(api, "/api/users", "POST", person)).json(),
    ).toEqual({ error: "user_identifier_taken" });

    await send(api, `/api/users/${user.id}`, "PUT", {
      ...person,
      access: { ...NO_ACCESS, orders: "edit" },
    });
    const code = (await (
      await send(api, `/api/users/${user.id}/code`, "POST")
    ).json()) as { code: string; expiresAt: string };
    expect(code.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$/);
    await send(api, `/api/users/${user.id}/block`, "POST");
    expect(
      await (await send(api, `/api/users/${user.id}/code`, "POST")).json(),
    ).toEqual({ error: "user_blocked" });

    const { items } = await history(api, "?area=users");
    expect(items.map((entry) => entry.title)).toEqual([
      "User Ravi",
      "Sign-in code for Ravi",
      "User Ravi",
      "User Ravi",
    ]);
    expect(items[0]?.changes).toEqual([
      { field: "Status", before: "Active", after: "Blocked" },
    ]);
    expect(items[2]?.changes).toEqual([
      { field: "Orders", before: "View", after: "Edit" },
    ]);
    expect(JSON.stringify(items)).not.toContain(code.code);
  });

  test("keeps one active admin", async () => {
    const api = createDevInstance().app;
    const { user } = (await (
      await send(api, "/api/users", "POST", { ...person, role: "admin" })
    ).json()) as { user: ManagedUser };
    const blocked = await send(api, `/api/users/${user.id}/block`, "POST");
    expect(await blocked.json()).toEqual({ error: "last_admin" });
  });

  test("records business changes with only the changed fields", async () => {
    const api = createSampleApi();
    const list = (await (await api.request("/api/masters/color")).json()) as {
      records: { id: string; name: string }[];
    };
    const color = list.records[0]!;
    await send(api, `/api/masters/color/${color.id}`, "PUT", {
      kind: "color",
      name: "Renamed shade",
    });
    await send(api, `/api/masters/color/${color.id}`, "DELETE");
    const { items } = await history(api);
    expect(
      items.map(({ action, title, changes }) => [action, title, changes]),
    ).toEqual([
      ["deleted", "Color Renamed shade", []],
      [
        "edited",
        "Color Renamed shade",
        [{ field: "Name", before: color.name, after: "Renamed shade" }],
      ],
    ]);
    expect((await history(api, "?action=deleted")).items).toHaveLength(1);
    expect((await history(api, "?q=renamed&area=orders")).items).toEqual([]);
  });

  test("refuses staff the way the server does", async () => {
    const instance = createSampleInstance();
    const access: StaffAccess = { ...NO_ACCESS, orders: "view" };
    Object.assign(instance.data.user, { role: "staff", access });
    const api = instance.app;
    const orders = await api.request(
      "/api/orders?company=test-company&sort=date&direction=desc",
    );
    expect(orders.status).toBe(200);
    for (const [path, method] of [
      ["/api/users", "GET"],
      ["/api/history", "GET"],
      ["/api/orders", "POST"],
      ["/api/tracker?company=test-company", "GET"],
      ["/api/recycle-bin?company=test-company", "GET"],
      ["/api/color-recipes", "GET"],
      ["/api/masters/party/register", "GET"],
    ] as const) {
      const response = await send(
        api,
        path,
        method,
        method === "POST" ? {} : undefined,
      );
      expect(`${method} ${path} ${response.status}`).toBe(
        `${method} ${path} 403`,
      );
    }
  });
});
