import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { cleanupAuthState } from "./auth-maintenance";

function database(loginCodeIds: string[]) {
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const body: unknown = JSON.parse(init?.body ?? "{}");
      if (
        !body ||
        typeof body !== "object" ||
        !("query" in body) ||
        typeof body.query !== "string"
      )
        throw new Error("invalid_maintenance_fixture");
      const query = body.query;
      queries.push(query);
      if (query.startsWith("select ")) {
        expect(query).toMatch(/order by .* limit 100$/);
        const table = /from `([^`]+)`/.exec(query)?.[1];
        const field =
          table === "telegram_pending_actions"
            ? "nonce"
            : table === "telegram_drafts"
              ? "actor_id"
              : table === "rate_limits"
                ? "key"
                : "id";
        const rows =
          table === "login_codes" ? loginCodeIds.map((id) => [id]) : [];
        return Response.json(
          {
            rows,
            types: [{ name: field, type: "VARCHAR" }],
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "auth-maintenance-test" } },
        );
      }
      expect(query).toMatch(/^delete from `login_codes` where /);
      return Response.json(
        { rows: [], types: [], rowsAffected: loginCodeIds.length },
        { headers: { "TiDB-Session": "auth-maintenance-test" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

describe("bounded authentication maintenance", () => {
  test("deletes only the selected expired login code batch and rechecks the cutoff", async () => {
    const ids = Array.from(
      { length: 100 },
      (_, index) =>
        `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    const fixture = database(ids);
    const result = await cleanupAuthState(
      fixture.db,
      new Date("2026-11-07T12:00:00.000Z"),
    );
    expect(result.deletedLoginCodes).toBe(100);
    const selection = fixture.queries.find(
      (query) => query.startsWith("select ") && query.includes("`login_codes`"),
    );
    const deletion = fixture.queries.find((query) =>
      query.startsWith("delete "),
    );
    expect(selection).toContain("`expires_at` <= '2026-11-07T11:45:00.000Z'");
    expect(deletion).toContain("`expires_at` <= '2026-11-07T11:45:00.000Z'");
    expect(deletion).toContain("`id` in (");
    for (const id of ids) expect(deletion).toContain(id);
    expect(deletion).not.toContain("00000000-0000-4000-8000-000000000100");
    expect(
      fixture.queries.filter((query) => query.startsWith("delete ")),
    ).toHaveLength(1);
    expect(
      fixture.queries.some((query) => query.includes("management_events")),
    ).toBe(false);
  });

  test("an empty indexed batch does not issue any delete", async () => {
    const fixture = database([]);
    expect(await cleanupAuthState(fixture.db)).toEqual({
      deletedLoginCodes: 0,
      deletedTelegramActions: 0,
      deletedTelegramDrafts: 0,
      deletedRequests: 0,
      deletedWindows: 0,
    });
    expect(fixture.queries).toHaveLength(5);
    expect(fixture.queries.every((query) => query.startsWith("select "))).toBe(
      true,
    );
  });

  test("deletes expired telegram_drafts grouped by chat_id with the cutoff rechecked", async () => {
    const queries: string[] = [];
    const client = connect({
      host: "database.example.invalid",
      username: "test",
      password: "test",
      database: "test",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query: string;
        };
        queries.push(body.query);
        if (body.query.startsWith("select ")) {
          const isDrafts = body.query.includes("`telegram_drafts`");
          if (!isDrafts) {
            return Response.json(
              { rows: [], types: [], rowsAffected: 0 },
              { headers: { "TiDB-Session": "draft-maint" } },
            );
          }
          return Response.json(
            {
              rows: [
                ["101", "101"],
                ["202", "-100999"],
                ["303", "-100999"],
              ],
              types: [
                { name: "actor_id", type: "VARCHAR" },
                { name: "chat_id", type: "VARCHAR" },
              ],
              rowsAffected: 0,
            },
            { headers: { "TiDB-Session": "draft-maint" } },
          );
        }
        return Response.json(
          { rows: [], types: [], rowsAffected: 1 },
          { headers: { "TiDB-Session": "draft-maint" } },
        );
      },
    });
    const result = await cleanupAuthState(
      drizzle({ client }),
      new Date("2026-11-07T12:00:00.000Z"),
    );
    expect(result.deletedTelegramDrafts).toBe(2);
    const deletes = queries.filter((q) => q.startsWith("delete "));
    expect(deletes).toHaveLength(2);
    expect(deletes[0]).toContain("`telegram_drafts`");
    expect(deletes[0]).toContain("`expires_at` <= '2026-11-07T11:45:00.000Z'");
    expect(deletes[1]).toContain("`chat_id` = '-100999'");
    expect(deletes[1]).toContain("'202', '303'");
  });
});
