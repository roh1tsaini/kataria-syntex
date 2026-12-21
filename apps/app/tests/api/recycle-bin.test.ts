import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";
import {
  fixtureWorkRoleId,
  fixtureWorkRoleRow,
  writeAuthority,
} from "../../src/server/db/auth-fixture";

afterEach(() => mock.restore());

const token = "A".repeat(43);
const headers = {
  Authorization: `Bearer ${token}`,
  "X-App-Version": APP_VERSION,
};
const databaseEnv = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
} as Env;

function session(
  role = "staff",
  assigned = false,
  permissions = fixtureWorkRoleRow.permissions,
) {
  const now = new Date();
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
          role,
          "active",
          "1",
          assigned ? fixtureWorkRoleId : null,
          null,
          null,
          new Date(now.getTime() + 30 * 86_400_000).toISOString(),
          now.toISOString(),
          ...Object.values(
            assigned
              ? { ...fixtureWorkRoleRow, permissions, all_work_permissions: 0 }
              : Object.fromEntries(
                  Object.keys(fixtureWorkRoleRow).map((key) => [key, null]),
                ),
          ).map((value) => (value === null ? null : String(value))),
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

function authorized(permissions: string[]) {
  return spyOn(globalThis, "fetch").mockResolvedValueOnce(
    session("staff", true, JSON.stringify(permissions)),
  );
}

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

const SEND_ID = "d1000000-0000-4000-8000-000000000001";
const RECEIVE_ID = "e1000000-0000-4000-8000-000000000001";

describe("recycle-bin job work restore permission gates", () => {
  test.each([
    ["job_work_send", SEND_ID],
    ["job_work_receive", RECEIVE_ID],
  ])(
    "%s restore denies a role holding only history.restore",
    async (entity, id) => {
      const transport = authorized(["history.restore"]);
      const response = await app.request(
        `/api/recycle-bin/${entity}/${id}/restore`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    ["job_work_send", SEND_ID],
    ["job_work_receive", RECEIVE_ID],
  ])(
    "%s restore denies a role holding only job_work.manage",
    async (entity, id) => {
      const transport = authorized(["job_work.manage"]);
      const response = await app.request(
        `/api/recycle-bin/${entity}/${id}/restore`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    ["job_work_send", SEND_ID],
    ["job_work_receive", RECEIVE_ID],
  ])(
    "%s restore denies a role with no work permissions",
    async (entity, id) => {
      const transport = authorized([]);
      const response = await app.request(
        `/api/recycle-bin/${entity}/${id}/restore`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    ["job_work_send", SEND_ID],
    ["job_work_receive", RECEIVE_ID],
  ])("%s restore denies a stock.view-only role", async (entity, id) => {
    const transport = authorized(["stock.view", "history.restore"]);
    const response = await app.request(
      `/api/recycle-bin/${entity}/${id}/restore`,
      { method: "POST", headers },
      databaseEnv,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe("recycle-bin restore entity validation", () => {
  test.each(["unknown_entity", "job_work", "orders"])(
    "rejects invalid entity %s with 404 before business SQL",
    async (entity) => {
      const transport = authorized(["history.restore", "job_work.manage"]);
      const response = await app.request(
        `/api/recycle-bin/${entity}/${SEND_ID}/restore`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  test("rejects an id longer than 36 characters with 404", async () => {
    const transport = authorized(["history.restore", "job_work.manage"]);
    const response = await app.request(
      `/api/recycle-bin/job_work_send/${"x".repeat(37)}/restore`,
      { method: "POST", headers },
      databaseEnv,
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe("recycle-bin color recipe restore gates and flow", () => {
  test.each([
    [["history.restore"], "history.restore only"],
    [["masters.manage"], "masters.manage only"],
    [["stock.view", "history.restore"], "stock.view with history.restore"],
    [[], "no permissions"],
  ])(
    "color_recipe restore denies a role holding %j (%s)",
    async (permissions) => {
      const transport = authorized(permissions);
      const response = await app.request(
        `/api/recycle-bin/color_recipe/rec-1/restore`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "forbidden" });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  function restoreFetch(
    options: {
      duplicate?: boolean;
      expired?: boolean;
      missingColor?: boolean;
    } = {},
  ) {
    const authority = writeAuthority("staff");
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
        return session(
          "staff",
          true,
          JSON.stringify(["masters.manage", "history.restore"]),
        );
      for (const entry of authority) {
        if (entry.query.test(query)) return rowReply(entry.row);
      }
      if (query.includes("insert into `app_settings`")) return emptyReply();
      if (query.includes("from `app_settings`") && /for update/i.test(query))
        return rowReply({ key: "lock:color_recipe:save" });
      if (query.includes("from `color_recipes`") && /for update/i.test(query))
        return rowReply({
          id: "rec-1",
          denier: "300 lichi",
          color_id: "color-2",
          note: "Restored trial",
          created_at: "2026-11-26T09:00:00.000Z",
          updated_at: deletedAt,
          deleted_at: deletedAt,
        });
      if (query.includes("from `qualities`"))
        return rowReply({ name: "300 LICHI" });
      if (query.includes("from `colors`"))
        return options.missingColor
          ? emptyReply()
          : rowReply({ id: "color-2", name: "Royal Blue" });
      if (query.includes("select `id`, `denier` from `color_recipes`"))
        return options.duplicate
          ? rowReply({ id: "rec-2", denier: "300 LICHI" })
          : emptyReply();
      if (query.includes("update `color_recipes`")) return emptyReply();
      throw new Error(`Unexpected query: ${query}`);
    }) as typeof fetch);
  }

  test("color_recipe restore succeeds with both permissions", async () => {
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
    ).toBe(false);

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
  });
});

describe("recycle-bin job work restore flow", () => {
  test.each([
    ["job_work_send", SEND_ID],
    ["job_work_receive", RECEIVE_ID],
  ])(
    "%s restore returns 404 when the record does not exist",
    async (entity, id) => {
      const authority = writeAuthority("staff");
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
          return session(
            "staff",
            true,
            JSON.stringify(["history.restore", "job_work.manage"]),
          );
        for (const entry of authority) {
          if (entry.query.test(query)) return rowReply(entry.row);
        }
        // The operation record lookup finds nothing, so the restore 404s.
        if (query.includes("from `operation_records`")) return emptyReply();
        throw new Error(`Unexpected query: ${query}`);
      }) as typeof fetch);
      const response = await app.request(
        `/api/recycle-bin/${entity}/${id}/restore`,
        { method: "POST", headers },
        databaseEnv,
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
      const queries = transport.mock.calls.map((call) =>
        String(
          (JSON.parse(String(call[1]?.body ?? "{}")) as { query?: string })
            .query ?? "",
        ),
      );
      expect(queries.some((q) => /rollback/i.test(q))).toBe(true);
      expect(queries.some((q) => /insert into/i.test(q))).toBe(false);
    },
  );
});
