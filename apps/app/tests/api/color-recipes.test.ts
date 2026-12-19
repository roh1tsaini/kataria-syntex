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
  color_name: "Maroon",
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

describe("detached color recipe routes", () => {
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
    "GET /api/color-recipes reads the detached list with %s",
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
            colorName: "Maroon",
            createdAt: "2026-11-26T09:00:00.000Z",
            updatedAt: "2026-11-26T09:00:00.000Z",
          },
        ],
      });
      expect(transport).toHaveBeenCalledTimes(2);
      const listQuery = String(transport.mock.calls[1]?.[1]?.body ?? "");
      expect(listQuery).toContain("from `color_recipes`");
    },
  );

  test("POST /api/color-recipes denies a stock.view-only role", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(["stock.view"]),
    );
    const response = await post("/api/color-recipes", { colorName: "Blue" });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("PUT /api/color-recipes/:id denies a stock.view-only role", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      session(["stock.view"]),
    );
    const response = await put("/api/color-recipes/rec-1", {
      colorName: "Blue",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test.each([{}, { colorName: "" }, { colorName: "x".repeat(121) }])(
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

  test("POST /api/color-recipes creates a detached item with masters.manage", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(["masters.manage"], [reply(), reply()]))
      transport.mockResolvedValueOnce(item);
    // No X-Operation-Id: the detached list keeps no operation records.
    const response = await post("/api/color-recipes", {
      colorName: "Royal Blue",
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      item: {
        id: string;
        colorName: string;
        createdAt: string;
        updatedAt: string;
      };
    };
    expect(body.item.colorName).toBe("Royal Blue");
    expect(typeof body.item.id).toBe("string");
    expect(transport).toHaveBeenCalledTimes(8);
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    const insert = bodies.find((body) =>
      body.includes("insert into `color_recipes`"),
    );
    expect(insert).toContain("Royal Blue");
    expect(insert).not.toContain("insert into `colors`");
  });

  test("PUT /api/color-recipes/:id renames the item with masters.manage", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(
      ["masters.manage"],
      [reply(storedRow), reply(), reply()],
    ))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-1", {
      colorName: "Royal Blue",
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      item: { id: string; colorName: string };
    };
    expect(body.item).toMatchObject({ id: "rec-1", colorName: "Royal Blue" });
    expect(transport).toHaveBeenCalledTimes(9);
    const update = transport.mock.calls
      .map((call) => String(call[1]?.body ?? ""))
      .find((body) => body.includes("update `color_recipes`"));
    expect(update).toContain("Royal Blue");
  });

  test("PUT /api/color-recipes/:id answers 404 for a missing item", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies(["masters.manage"], [reply(), reply()]))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-9", {
      colorName: "Royal Blue",
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    const lastQuery = String(transport.mock.calls.at(-1)?.[1]?.body ?? "");
    expect(lastQuery).toContain("ROLLBACK");
  });
});
