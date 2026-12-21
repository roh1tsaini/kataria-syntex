import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
} from "../../src/server/db/auth-fixture";

afterEach(() => mock.restore());

const token = "A".repeat(43);
const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
  "Content-Type": "application/json",
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

/** Session read reply for a staff member holding the given work permissions. */
function session(permissions: string[]) {
  const now = new Date();
  const workRole = {
    ...fixtureWorkRoleRow,
    permissions: JSON.stringify(permissions),
    all_work_permissions: 0,
  };
  return Response.json(
    {
      rows: [
        [
          "staff",
          "Staff member",
          "staff.member",
          "+919987654321",
          null,
          "session",
          "device",
          "Browser",
          "web",
          "staff",
          "active",
          "1",
          fixtureWorkRoleId,
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
          ...Object.values(workRole).map((value) =>
            value === null ? null : String(value),
          ),
        ],
      ],
      types: [
        { name: "user_id", type: "VARCHAR" },
        { name: "name", type: "VARCHAR" },
        { name: "username", type: "VARCHAR" },
        { name: "phone", type: "VARCHAR" },
        { name: "email", type: "VARCHAR" },
        { name: "session_id", type: "VARCHAR" },
        { name: "device_id", type: "VARCHAR" },
        { name: "device_label", type: "VARCHAR" },
        { name: "device_platform", type: "VARCHAR" },
        { name: "role", type: "VARCHAR" },
        { name: "status", type: "VARCHAR" },
        { name: "permission_version", type: "INT" },
        { name: "work_role_id", type: "VARCHAR" },
        { name: "session_revoked_at", type: "VARCHAR" },
        { name: "device_revoked_at", type: "VARCHAR" },
        { name: "expires_at", type: "VARCHAR" },
        { name: "last_seen_at", type: "VARCHAR" },
        ...Object.entries(fixtureWorkRoleRow).map(([name, value]) => ({
          name,
          type: typeof value === "number" ? "INT" : "VARCHAR",
        })),
      ],
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function reply(row?: Record<string, string | number | null>) {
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
      rowsAffected: 1,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

/** Ordered replies for one authenticated color recipe write transaction. */
function writeReplies(permissions: string[], writes: Response[]) {
  return [
    session(permissions),
    reply(),
    reply({
      id: "staff",
      role: "staff",
      status: "active",
      permission_version: 1,
      work_role_id: fixtureWorkRoleId,
    }),
    reply({
      id: "device",
      revoked_at: null,
      last_seen_at: new Date().toISOString(),
    }),
    reply({
      id: "session",
      revoked_at: null,
      expires_at: "2099-01-01T00:00:00.000Z",
    }),
    reply({ ...fixtureWorkRoleRow }),
    ...writes,
  ];
}

const storedRow = {
  id: "rec-1",
  denier: "150/48",
  color_id: "color-1",
  color_name: "Maroon",
  note: "Standard maroon trial",
  created_at: "2026-11-26T09:00:00.000Z",
  updated_at: "2026-11-26T09:00:00.000Z",
  deleted_at: null,
};

function post(path: string, body: unknown) {
  return app.request(
    path,
    { method: "POST", headers, body: JSON.stringify(body) },
    databaseEnv,
  );
}

function put(path: string, body: unknown) {
  return app.request(
    path,
    { method: "PUT", headers, body: JSON.stringify(body) },
    databaseEnv,
  );
}

function del(path: string) {
  return app.request(path, { method: "DELETE", headers }, databaseEnv);
}

describe("color recipe routes", () => {
  test("GET /api/color-recipes rejects an anonymous request before any SQL", async () => {
    const transport = spyOn(globalThis, "fetch");
    const response = await app.request(
      "/api/color-recipes",
      { headers: { "X-App-Version": APP_VERSION } },
      databaseEnv,
    );
    expect(response.status).toBe(401);
    expect(transport).not.toHaveBeenCalled();
  });

  test("GET /api/color-recipes denies a role with no work permissions", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session([]),
    );
    const response = await app.request(
      "/api/color-recipes",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test.each([["stock.view"], ["masters.manage"]])(
    "GET /api/color-recipes reads joined recipes with %s",
    async (permission) => {
      const transport = spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(session([permission]))
        .mockResolvedValueOnce(reply(storedRow));
      const response = await app.request(
        "/api/color-recipes",
        { headers },
        databaseEnv,
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        items: [
          {
            id: "rec-1",
            denier: "150/48",
            colorId: "color-1",
            colorName: "Maroon",
            note: "Standard maroon trial",
            createdAt: "2026-11-26T09:00:00.000Z",
            updatedAt: "2026-11-26T09:00:00.000Z",
          },
        ],
      });
      expect(transport).toHaveBeenCalledTimes(2);
      const listQuery = String(transport.mock.calls[1]?.[1]?.body ?? "");
      expect(listQuery).toContain("from `color_recipes`");
      expect(listQuery).toContain("inner join `colors`");
    },
  );

  test("POST /api/color-recipes denies a stock.view-only role", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(["stock.view"]),
    );
    const response = await post("/api/color-recipes", {
      denier: "150/48",
      colorId: "color-1",
      note: "",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("PUT /api/color-recipes/:id denies a stock.view-only role", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(["stock.view"]),
    );
    const response = await put("/api/color-recipes/rec-1", {
      denier: "150/48",
      colorId: "color-1",
      note: "",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test.each([
    {},
    { denier: "", colorId: "color-1" },
    { denier: "150/48", colorId: "" },
    { denier: "x".repeat(61), colorId: "color-1" },
    { denier: "150/48", colorId: "x".repeat(37) },
    {
      denier: "150/48",
      colorId: "color-1",
      note: "x".repeat(1001),
    },
  ])(
    "POST /api/color-recipes rejects an invalid body %j before any write",
    async (body) => {
      const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
        session(["masters.manage"]),
      );
      const response = await post("/api/color-recipes", body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test("POST /api/color-recipes creates a recipe with a default empty note", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(
      ["masters.manage"],
      [
        reply({ name: "150/48" }),
        reply({ id: "color-1", name: "Maroon" }),
        reply(),
        reply(),
        reply(),
        reply(),
        reply(),
      ],
    ))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/color-recipes", {
      denier: " 150/48 ",
      colorId: " color-1 ",
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      item: {
        id: string;
        denier: string;
        colorId: string;
        colorName: string;
        note: string;
        createdAt: string;
        updatedAt: string;
      };
    };
    expect(body.item).toMatchObject({
      denier: "150/48",
      colorId: "color-1",
      colorName: "Maroon",
      note: "",
    });
    expect(typeof body.item.id).toBe("string");
    expect(transport).toHaveBeenCalledTimes(13);
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    const insert = bodies.find((body) =>
      body.includes("insert into `color_recipes`"),
    );
    expect(insert).toContain("150/48");
    expect(insert).toContain("color-1");
    expect(insert).not.toContain("color_name");
    expect(bodies.some((body) => body.includes("lock:color_recipe:save"))).toBe(
      true,
    );
    const duplicateScan = bodies.find(
      (body) =>
        body.includes("from `color_recipes`") &&
        body.includes("`color_recipes`.`deleted_at` is null"),
    );
    expect(duplicateScan).toContain("color-1");
  });

  test("PUT /api/color-recipes/:id updates all recipe fields", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(
      ["masters.manage"],
      [
        reply(storedRow),
        reply({ name: "300/96" }),
        reply({ id: "color-2", name: "Royal Blue" }),
        reply(),
        reply(),
        reply(),
        reply(),
        reply(),
      ],
    ))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-1", {
      denier: "300/96",
      colorId: "color-2",
      note: "Updated trial",
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      item: {
        id: string;
        denier: string;
        colorId: string;
        colorName: string;
        note: string;
      };
    };
    expect(body.item).toMatchObject({
      id: "rec-1",
      denier: "300/96",
      colorId: "color-2",
      colorName: "Royal Blue",
      note: "Updated trial",
    });
    expect(transport).toHaveBeenCalledTimes(14);
    const update = transport.mock.calls
      .map((call) => String(call[1]?.body ?? ""))
      .find((body) => body.includes("update `color_recipes`"));
    expect(update).toContain("300/96");
    expect(update).toContain("color-2");
    expect(update).toContain("Updated trial");
  });

  test("PUT /api/color-recipes/:id answers 404 for a missing item", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(["masters.manage"], [reply(), reply()]))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-9", {
      denier: "300/96",
      colorId: "color-2",
      note: "Updated trial",
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    const lastQuery = String(transport.mock.calls.at(-1)?.[1]?.body ?? "");
    expect(lastQuery).toContain("ROLLBACK");
  });

  test("DELETE /api/color-recipes/:id denies a stock.view-only role", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(["stock.view"]),
    );
    const response = await del("/api/color-recipes/rec-1");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("DELETE /api/color-recipes/:id soft deletes an active recipe with 204", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(
      ["masters.manage"],
      [reply({ id: "rec-1" }), reply(), reply(), reply(), reply()],
    ))
      transport.mockResolvedValueOnce(item);
    const response = await del("/api/color-recipes/rec-1");
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(transport).toHaveBeenCalledTimes(11);
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    const targetLock = bodies.find(
      (body) =>
        body.includes("select `id` from `color_recipes`") &&
        body.includes("for update"),
    );
    expect(targetLock).toContain("`color_recipes`.`deleted_at` is null");
    const update = bodies.find((body) =>
      body.includes("update `color_recipes`"),
    );
    expect(update).toContain("`deleted_at`");
    expect(update).toContain("`updated_at`");
  });

  test("DELETE /api/color-recipes/:id answers 404 for a missing or binned recipe", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(["masters.manage"], [reply(), reply()]))
      transport.mockResolvedValueOnce(item);
    const response = await del("/api/color-recipes/rec-9");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    const lastQuery = String(transport.mock.calls.at(-1)?.[1]?.body ?? "");
    expect(lastQuery).toContain("ROLLBACK");
  });

  test("POST /api/color-recipes rejects a duplicate denier and color with 409", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(
      ["masters.manage"],
      [
        reply({ name: "300 LICHI" }),
        reply({ id: "color-2", name: "Royal Blue" }),
        reply(),
        reply(),
        reply({ id: "rec-2", denier: "300 lichi" }),
        reply(),
      ],
    ))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/color-recipes", {
      denier: " 300 LICHI ",
      colorId: "color-2",
      note: "",
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "color_recipe_taken" });
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    expect(
      bodies.some((body) => body.includes("insert into `color_recipes`")),
    ).toBe(false);
    expect(bodies.at(-1)).toContain("ROLLBACK");
  });

  test("PUT /api/color-recipes/:id rejects a duplicate denier and color with 409", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(
      ["masters.manage"],
      [
        reply(storedRow),
        reply({ name: "300 LICHI" }),
        reply({ id: "color-2", name: "Royal Blue" }),
        reply(),
        reply(),
        reply({
          id: "rec-2",
          denier: "300 LICHI",
        }),
        reply(),
      ],
    ))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-1", {
      denier: "300 lichi",
      colorId: "color-2",
      note: "Updated trial",
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "color_recipe_taken" });
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    expect(bodies.some((body) => body.includes("update `color_recipes`"))).toBe(
      false,
    );
    expect(bodies.at(-1)).toContain("ROLLBACK");
  });
});
