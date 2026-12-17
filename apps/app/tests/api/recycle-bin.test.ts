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
