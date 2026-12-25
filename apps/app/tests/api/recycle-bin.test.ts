import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import { writeAuthority } from "../../src/server/db/auth-fixture";
import { databaseEnv, headers, sessionReply } from "./session-fixture";

afterEach(() => mock.restore());

function emptyReply() {
  return Response.json(
    { rows: [], types: [], rowsAffected: 0 },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function rowReply(row: Record<string, string | number | null>) {
  return Response.json(
    {
      rows: [
        Object.values(row).map((value) =>
          value === null ? null : String(value),
        ),
      ],
      types: Object.entries(row).map(([name, value]) => ({
        name,
        type: typeof value === "number" ? "INT" : "VARCHAR",
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
}

function authorityReply(query: string, userId: string): Response | null {
  const authority = writeAuthority(userId);
  for (const entry of authority) {
    if (!entry.query.test(query)) continue;
    const row = entry.row;
    if (query.includes("from `users`"))
      return rowReply({
        id: row.id ?? null,
        name: row.name ?? null,
        phone: row.phone ?? null,
        email: row.email ?? null,
        status: row.status ?? null,
        auth_version: row.auth_version ?? null,
      });
    if (query.includes("from `devices`"))
      return rowReply({
        id: row.id ?? null,
        revoked_at: row.revoked_at ?? null,
        last_seen_at: row.last_seen_at ?? null,
      });
    return rowReply({
      id: row.id ?? null,
      revoked_at: row.revoked_at ?? null,
      expires_at: row.expires_at ?? null,
    });
  }
  return null;
}

const SEND_ID = "d1000000-0000-4000-8000-000000000001";
const RECEIVE_ID = "e1000000-0000-4000-8000-000000000001";

describe("recycle-bin restore validation", () => {
  test.each(["unknown_entity", "job_work", "orders"])(
    "rejects invalid entity %s with 404 before business SQL",
    async (entity) => {
      const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
        sessionReply(),
      );
      const response = await app.request(
        `/api/recycle-bin/${entity}/${SEND_ID}/restore?company=company-1`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test("rejects an id longer than 36 characters with 404", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply(),
    );
    const response = await app.request(
      `/api/recycle-bin/job_work_send/${"x".repeat(37)}/restore?company=company-1`,
      { method: "POST", headers },
      databaseEnv,
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["order", "order-1"],
    ["challan", "ch-1"],
    ["job_work_send", SEND_ID],
    ["job_work_receive", RECEIVE_ID],
  ])("%s restore requires a company query parameter", async (entity, id) => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      sessionReply(),
    );
    const response = await app.request(
      `/api/recycle-bin/${entity}/${id}/restore`,
      { method: "POST", headers },
      databaseEnv,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe("recycle-bin color recipe restore flow", () => {
  function restoreFetch(
    options: {
      duplicate?: boolean;
      expired?: boolean;
      missingColor?: boolean;
      binnedQuality?: boolean;
      binnedColor?: boolean;
    } = {},
  ) {
    const userId = "staff";
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    const deletedAt = options.expired
      ? new Date(Date.now() - 31 * 86_400_000).toISOString()
      : recent;
    const transport = spyOn(globalThis, "fetch");
    transport.mockClear();
    return transport.mockImplementation((async (
      _url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      const query = body.query ?? "";
      if (/^(begin|commit|rollback)$/i.test(query)) return emptyReply();
      if (query.includes("from `sessions`") && !/for update/i.test(query))
        return sessionReply({ userId });
      const authority = authorityReply(query, userId);
      if (authority) return authority;
      if (query.includes("insert into `app_settings`")) return emptyReply();
      if (query.includes("from `app_settings`") && /for update/i.test(query))
        return rowReply({ key: "lock:color_recipe:save" });
      if (query.includes("select `id` from `color_recipes`"))
        return options.duplicate ? rowReply({ id: "rec-2" }) : emptyReply();
      if (query.includes("from `color_recipes`") && /for update/i.test(query))
        return rowReply({
          id: "rec-1",
          quality_id: "quality-2",
          color_id: "color-2",
          note: "Restored trial",
          swatch_hex: "#2f89c5",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: deletedAt,
          deleted_at: deletedAt,
        });
      if (query.includes("from `qualities`"))
        return rowReply({
          id: "quality-2",
          name: "300 LICHI",
          deleted_at: options.binnedQuality ? recent : null,
        });
      if (query.includes("from `colors`"))
        return options.missingColor
          ? emptyReply()
          : rowReply({
              id: "color-2",
              name: "Royal Blue",
              deleted_at: options.binnedColor ? recent : null,
            });
      if (query.includes("update `color_recipes`")) return emptyReply();
      throw new Error(`Unexpected query: ${query}`);
    }) as unknown as typeof fetch);
  }

  test("color_recipe restore succeeds without a company query", async () => {
    const transport = restoreFetch();
    const response = await app.request(
      "/api/recycle-bin/color_recipe/rec-1/restore",
      { method: "POST", headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "restored" });
    const queries = transport.mock.calls.map((call) =>
      String(
        (JSON.parse(String(call[1]?.body ?? "{}")) as { query?: string })
          .query ?? "",
      ),
    );
    expect(queries.some((q) => q.includes("lock:color_recipe:save"))).toBe(
      true,
    );
    const update = queries.find((q) => q.includes("update `color_recipes`"));
    expect(update).toContain("`deleted_at` = null");
    expect(update).not.toContain("swatch_hex");
  });

  test("color_recipe restore maps duplicate, expired and binned-color failures", async () => {
    const duplicate = restoreFetch({ duplicate: true });
    const duplicateResponse = await app.request(
      "/api/recycle-bin/color_recipe/rec-1/restore",
      { method: "POST", headers },
      databaseEnv,
    );
    expect(duplicateResponse.status).toBe(409);
    expect(await duplicateResponse.json()).toEqual({
      error: "color_recipe_taken",
    });
    const duplicateQueries = duplicate.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    expect(duplicateQueries.some((q) => q.includes("ROLLBACK"))).toBe(true);
    expect(
      duplicateQueries.some((q) => q.includes("update `color_recipes`")),
    ).toBe(false);

    const expired = restoreFetch({ expired: true });
    const expiredResponse = await app.request(
      "/api/recycle-bin/color_recipe/rec-1/restore",
      { method: "POST", headers },
      databaseEnv,
    );
    expect(expiredResponse.status).toBe(404);
    expect(await expiredResponse.json()).toEqual({ error: "not_found" });
    const expiredQueries = expired.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    expect(expiredQueries.some((q) => q.includes("ROLLBACK"))).toBe(true);
    expect(
      expiredQueries.some((q) => q.includes("lock:color_recipe:save")),
    ).toBe(true);
    expect(
      expiredQueries.findIndex((q) => q.includes("lock:color_recipe:save")),
    ).toBeLessThan(
      expiredQueries.findIndex(
        (q) => q.includes("from `color_recipes`") && /for update/i.test(q),
      ),
    );

    const missingColor = restoreFetch({ missingColor: true });
    const missingColorResponse = await app.request(
      "/api/recycle-bin/color_recipe/rec-1/restore",
      { method: "POST", headers },
      databaseEnv,
    );
    expect(missingColorResponse.status).toBe(400);
    expect(await missingColorResponse.json()).toEqual({
      error: "invalid_request",
    });
    const missingColorQueries = missingColor.mock.calls.map((call) =>
      String(call[1]?.body ?? ""),
    );
    expect(missingColorQueries.some((q) => q.includes("ROLLBACK"))).toBe(true);

    for (const options of [
      { binnedQuality: true },
      { binnedColor: true },
    ] as const) {
      const binned = restoreFetch(options);
      const binnedResponse = await app.request(
        "/api/recycle-bin/color_recipe/rec-1/restore",
        { method: "POST", headers },
        databaseEnv,
      );
      expect(binnedResponse.status).toBe(409);
      expect(await binnedResponse.json()).toEqual({
        error: "color_recipe_master_binned",
      });
      const binnedQueries = binned.mock.calls.map((call) =>
        String(call[1]?.body ?? ""),
      );
      expect(binnedQueries.some((q) => q.includes("ROLLBACK"))).toBe(true);
      expect(
        binnedQueries.some((q) => q.includes("update `color_recipes`")),
      ).toBe(false);
    }
  });
});

describe("recycle-bin job work restore flow", () => {
  test.each([
    ["job_work_send", SEND_ID],
    ["job_work_receive", RECEIVE_ID],
  ])(
    "%s restore returns 404 when the record does not exist in the company",
    async (entity, id) => {
      const userId = "staff";
      const transport = spyOn(globalThis, "fetch").mockImplementation((async (
        _url: string | URL | Request,
        init?: RequestInit,
      ) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query: string;
        };
        const query = body.query;
        if (/^(begin|commit|rollback)$/i.test(query)) return emptyReply();
        // The first query is the session lookup from requireAuth.
        if (query.includes("from `sessions`") && !/for update/i.test(query))
          return sessionReply({ userId });
        const authority = authorityReply(query, userId);
        if (authority) return authority;
        if (query.includes("from `companies`") && /for update/i.test(query))
          return rowReply({ id: "company-1" });
        // The operation record lookup finds nothing, so the restore 404s.
        if (query.includes("from `operation_records`")) return emptyReply();
        throw new Error(`Unexpected query: ${query}`);
      }) as unknown as typeof fetch);
      const response = await app.request(
        `/api/recycle-bin/${entity}/${id}/restore?company=company-1`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
      const bodies = transport.mock.calls.map((call) =>
        String(call[1]?.body ?? ""),
      );
      expect(bodies.some((body) => /rollback/i.test(body))).toBe(true);
      expect(bodies.some((body) => /insert into/i.test(body))).toBe(false);
      const opLookup = bodies.find((body) =>
        body.includes("from `operation_records`"),
      );
      expect(opLookup).toContain("company_id");
      expect(opLookup).toContain("company-1");
    },
  );
});

describe("recycle-bin firm scoping", () => {
  test("filters deleted orders and operations by firm while keeping color recipes shared", async () => {
    const userId = "staff";
    const bodies: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation((async (
      _url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        query: string;
      };
      const query = body.query;
      bodies.push(String(init?.body ?? ""));
      if (query.includes("from `sessions`")) return sessionReply({ userId });
      if (query.includes("count(*)")) return rowReply({ total: 0, count: 0 });
      if (/from `(companies|parties|qualities|colors|tare_items)`/.test(query))
        return emptyReply();
      if (query.includes("from `orders`")) return emptyReply();
      if (query.includes("from `operation_records`")) return emptyReply();
      if (query.includes("from `color_recipes`")) return emptyReply();
      throw new Error(`Unexpected query: ${query}`);
    }) as unknown as typeof fetch);
    const response = await app.request(
      "/api/recycle-bin?company=firm-a",
      { headers },
      databaseEnv,
    );
    expect(response.status).toBe(200);
    const orderQuery = bodies.find(
      (body) => body.includes("from `orders`") && body.includes("limit 51"),
    );
    expect(orderQuery).toContain("company_id");
    expect(orderQuery).toContain("firm-a");
    const opQuery = bodies.find(
      (body) =>
        body.includes("from `operation_records`") && body.includes("limit 51"),
    );
    expect(opQuery).toContain("company_id");
    expect(opQuery).toContain("firm-a");
    const recipeQuery = bodies.find(
      (body) =>
        body.includes("from `color_recipes`") && body.includes("limit 51"),
    );
    expect(recipeQuery).toBeDefined();
    expect(recipeQuery).not.toContain("firm-a");
    for (const table of [
      "companies",
      "parties",
      "qualities",
      "colors",
      "tare_items",
    ]) {
      const masterQuery = bodies.find(
        (body) =>
          body.includes(`from \`${table}\``) && body.includes("limit 51"),
      );
      expect(masterQuery).toBeDefined();
      expect(masterQuery).not.toContain("company_id");
      expect(masterQuery).not.toContain("firm-a");
    }
  });
});
