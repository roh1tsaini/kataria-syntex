import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import { APP_VERSION } from "../../src/server/lib/app-version";
import { databaseEnv, headers, sessionReply } from "./session-fixture";

afterEach(() => mock.restore());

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
function writeReplies(writes: Response[]) {
  return [
    sessionReply(),
    reply(),
    reply({
      id: "staff",
      name: "Staff member",
      phone: "+919987654321",
      email: null,
      status: "active",
      auth_version: 1,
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
    ...writes,
  ];
}

/** Matches the list select order: id, quality_id, denier, color_id, color_name, note, swatch_hex, timestamps, deleted_at. */
const storedRow = {
  id: "rec-1",
  quality_id: "quality-1",
  denier: "150/48",
  color_id: "color-1",
  color_name: "Maroon",
  note: "Standard maroon trial",
  swatch_hex: "#7a1e2e",
  created_at: "2026-11-26T09:00:00.000Z",
  updated_at: "2026-11-26T09:00:00.000Z",
  deleted_at: null,
};

/** Matches the table select order: id, quality_id, color_id, note, swatch_hex, timestamps, deleted_at. */
const currentRow = {
  id: "rec-1",
  quality_id: "quality-1",
  color_id: "color-1",
  note: "Standard maroon trial",
  swatch_hex: "#7a1e2e",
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

  test("GET /api/color-recipes reads joined live quality and color names", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(sessionReply())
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
          qualityId: "quality-1",
          denier: "150/48",
          colorId: "color-1",
          colorName: "Maroon",
          note: "Standard maroon trial",
          swatchHex: "#7a1e2e",
          createdAt: "2026-11-26T09:00:00.000Z",
          updatedAt: "2026-11-26T09:00:00.000Z",
        },
      ],
    });
    expect(transport).toHaveBeenCalledTimes(2);
    const listQuery = String(transport.mock.calls[1]?.[1]?.body ?? "");
    expect(listQuery).toContain("from `color_recipes`");
    expect(listQuery).toContain("inner join `qualities`");
    expect(listQuery).toContain("inner join `colors`");
  });

  test.each([
    {},
    { qualityId: "", colorId: "color-1" },
    { qualityId: "quality-1", colorId: "" },
    { qualityId: "x".repeat(37), colorId: "color-1" },
    { qualityId: "quality-1", colorId: "x".repeat(37) },
    {
      qualityId: "quality-1",
      colorId: "color-1",
      note: "x".repeat(1001),
    },
    {
      qualityId: "quality-1",
      colorId: "color-1",
      swatchHex: "#fff",
    },
    {
      qualityId: "quality-1",
      colorId: "color-1",
      swatchHex: "#12345g",
    },
    {
      qualityId: "quality-1",
      colorId: "color-1",
      swatchHex: "#A1B2C",
    },
    {
      qualityId: "quality-1",
      colorId: "color-1",
      swatchHex: "red",
    },
  ])(
    "POST /api/color-recipes rejects an invalid body %j before any write",
    async (body) => {
      const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
        sessionReply(),
      );
      const response = await post("/api/color-recipes", body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid_request" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test("POST /api/color-recipes creates a recipe with a default empty note and null swatch", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply({ id: "quality-1", name: "150/48" }),
      reply({ id: "color-1", name: "Maroon" }),
      reply(),
      reply(),
      reply(), // History
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/color-recipes", {
      qualityId: " quality-1 ",
      colorId: " color-1 ",
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      item: {
        id: string;
        qualityId: string;
        denier: string;
        colorId: string;
        colorName: string;
        note: string;
        swatchHex: string | null;
        createdAt: string;
        updatedAt: string;
      };
    };
    expect(body.item).toMatchObject({
      qualityId: "quality-1",
      denier: "150/48",
      colorId: "color-1",
      colorName: "Maroon",
      note: "",
      swatchHex: null,
    });
    expect(typeof body.item.id).toBe("string");
    expect(transport).toHaveBeenCalledTimes(13);
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    const insert = bodies.find((body) =>
      body.includes("insert into `color_recipes`"),
    );
    expect(insert).toContain("quality-1");
    expect(insert).toContain("color-1");
    expect(insert).not.toContain("color_name");
    expect(insert).not.toContain("Maroon");
    expect(insert).not.toContain("150/48");
    expect(insert).toContain("`swatch_hex`");
    expect(bodies.some((body) => body.includes("lock:color_recipe:save"))).toBe(
      true,
    );
    const duplicateScan = bodies.find(
      (body) =>
        body.includes("from `color_recipes`") &&
        body.includes("`color_recipes`.`deleted_at` is null"),
    );
    expect(duplicateScan).toContain("quality-1");
    expect(duplicateScan).toContain("color-1");
    expect(duplicateScan).toContain("for update");
    const lockIndex = bodies.findIndex((body) =>
      body.includes("lock:color_recipe:save"),
    );
    const qualityIndex = bodies.findIndex((body) =>
      body.includes("from `qualities`"),
    );
    expect(lockIndex).toBeGreaterThan(-1);
    expect(lockIndex).toBeLessThan(qualityIndex);
    expect(bodies.find((body) => body.includes("from `qualities`"))).toContain(
      "for update",
    );
  });

  test("POST /api/color-recipes normalizes uppercase swatchHex to lowercase", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply({ id: "quality-1", name: "150/48" }),
      reply({ id: "color-1", name: "Maroon" }),
      reply(),
      reply(),
      reply(), // History
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/color-recipes", {
      qualityId: "quality-1",
      colorId: "color-1",
      swatchHex: " #A1B2C3 ",
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      item: { swatchHex: string | null };
    };
    expect(body.item.swatchHex).toBe("#a1b2c3");
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    const insert = bodies.find((body) =>
      body.includes("insert into `color_recipes`"),
    );
    expect(insert).toContain("#a1b2c3");
    expect(insert).not.toContain("#A1B2C3");
  });

  test("PUT /api/color-recipes/:id updates all recipe fields", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply(currentRow),
      reply({ id: "quality-2", name: "300/96" }),
      reply({ id: "color-2", name: "Royal Blue" }),
      reply(),
      reply(),
      reply({ denier: "150/48", color: "Maroon" }), // Names before the change
      reply(), // History
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-1", {
      qualityId: "quality-2",
      colorId: "color-2",
      note: "Updated trial",
      swatchHex: "#2f89c5",
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      item: {
        id: string;
        qualityId: string;
        denier: string;
        colorId: string;
        colorName: string;
        note: string;
        swatchHex: string | null;
      };
    };
    expect(body.item).toMatchObject({
      id: "rec-1",
      qualityId: "quality-2",
      denier: "300/96",
      colorId: "color-2",
      colorName: "Royal Blue",
      note: "Updated trial",
      swatchHex: "#2f89c5",
    });
    expect(transport).toHaveBeenCalledTimes(15);
    const update = transport.mock.calls
      .map((call) => String(call[1]?.body ?? ""))
      .find((body) => body.includes("update `color_recipes`"));
    expect(update).toContain("quality-2");
    expect(update).toContain("color-2");
    expect(update).toContain("Updated trial");
    expect(update).toContain("#2f89c5");
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    const lock = bodies.findIndex((body) =>
      body.includes("lock:color_recipe:save"),
    );
    const current = bodies.findIndex(
      (body) =>
        body.includes("from `color_recipes`") && body.includes("for update"),
    );
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(current);
    expect(bodies.find((body) => body.includes("from `colors`"))).toContain(
      "for update",
    );
  });

  test("PUT /api/color-recipes/:id clears swatchHex when null is sent", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply(currentRow),
      reply({ id: "quality-1", name: "150/48" }),
      reply({ id: "color-1", name: "Maroon" }),
      reply(),
      reply(),
      reply(), // History
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-1", {
      qualityId: "quality-1",
      colorId: "color-1",
      note: "Standard maroon trial",
      swatchHex: null,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      item: { swatchHex: string | null };
    };
    expect(body.item.swatchHex).toBeNull();
    const update = transport.mock.calls
      .map((call) => String(call[1]?.body ?? ""))
      .find((body) => body.includes("update `color_recipes`"));
    expect(update).toContain("`swatch_hex` = null");
  });

  test("PUT /api/color-recipes/:id answers 404 for a missing item", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([reply(), reply(), reply(), reply()]))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-9", {
      qualityId: "quality-2",
      colorId: "color-2",
      note: "Updated trial",
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    const lastQuery = String(transport.mock.calls.at(-1)?.[1]?.body ?? "");
    expect(lastQuery).toContain("ROLLBACK");
  });

  test("DELETE /api/color-recipes/:id soft deletes an active recipe with 204", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply({ quality_id: "quality-1", color_id: "color-1" }),
      reply(),
      reply({ denier: "150/48", color: "Maroon" }), // Names for History
      reply(), // History
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await del("/api/color-recipes/rec-1");
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(transport).toHaveBeenCalledTimes(12);
    const bodies = transport.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    const targetLock = bodies.find(
      (body) =>
        body.includes("select `quality_id`, `color_id` from `color_recipes`") &&
        body.includes("for update"),
    );
    expect(targetLock).toContain("`color_recipes`.`deleted_at` is null");
    const update = bodies.find((body) =>
      body.includes("update `color_recipes`"),
    );
    expect(update).toContain("`deleted_at`");
    expect(update).toContain("`updated_at`");
    expect(
      bodies.findIndex((body) => body.includes("lock:color_recipe:save")),
    ).toBeLessThan(bodies.indexOf(targetLock ?? ""));
  });

  test("DELETE /api/color-recipes/:id answers 404 for a missing or binned recipe", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([reply(), reply(), reply(), reply()]))
      transport.mockResolvedValueOnce(item);
    const response = await del("/api/color-recipes/rec-9");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    const lastQuery = String(transport.mock.calls.at(-1)?.[1]?.body ?? "");
    expect(lastQuery).toContain("ROLLBACK");
  });

  test("POST /api/color-recipes rejects a duplicate quality and color with 409", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply({ id: "quality-2", name: "300 LICHI" }),
      reply({ id: "color-2", name: "Royal Blue" }),
      reply({ id: "rec-2" }),
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await post("/api/color-recipes", {
      qualityId: "quality-2",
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

  test("PUT /api/color-recipes/:id rejects a duplicate quality and color with 409", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (const item of writeReplies([
      reply(),
      reply(),
      reply(currentRow),
      reply({ id: "quality-2", name: "300 LICHI" }),
      reply({ id: "color-2", name: "Royal Blue" }),
      reply({ id: "rec-2" }),
      reply(),
    ]))
      transport.mockResolvedValueOnce(item);
    const response = await put("/api/color-recipes/rec-1", {
      qualityId: "quality-2",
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
