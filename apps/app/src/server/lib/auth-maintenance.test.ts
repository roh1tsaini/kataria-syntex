import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { cleanupAuthState } from "./auth-maintenance";

const NOW = new Date("2026-11-07T12:00:00.000Z");

/** Answers each delete with the next queued row count for its table, then 0. */
function database(deleted: Record<string, number[]> = {}) {
  const queries: string[] = [];
  const client = connect({
    host: "database.example.invalid",
    username: "test",
    password: "test",
    database: "test",
    fetch: async (_url, init) => {
      const { query } = JSON.parse(String(init?.body ?? "{}")) as {
        query: string;
      };
      queries.push(query);
      const table = /^delete from `([^`]+)`/.exec(query)?.[1] ?? "";
      return Response.json(
        { rows: [], types: [], rowsAffected: deleted[table]?.shift() ?? 0 },
        { headers: { "TiDB-Session": "auth-maintenance-test" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

describe("bounded authentication maintenance", () => {
  test("an idle run is one bounded, expiry-checked delete per table", async () => {
    const { db, queries } = database();
    expect(await cleanupAuthState(db, NOW)).toEqual({
      deletedLoginCodes: 0,
      deletedTelegramActions: 0,
      deletedTelegramDrafts: 0,
      deletedRequests: 0,
      deletedWindows: 0,
    });
    const login = "2026-11-07T11:45:00.000Z";
    const expected = [
      ["login_codes", "expires_at", login],
      ["telegram_pending_actions", "expires_at", login],
      ["telegram_drafts", "expires_at", login],
      ["qr_logins", "expires_at", "2026-11-07T12:00:00.000Z"],
      ["rate_limits", "window_start", "2026-11-06T12:00:00.000Z"],
    ];
    expect(queries).toHaveLength(expected.length);
    for (const [table, column, cutoff] of expected) {
      const query = queries.find((q) => q.includes(`from \`${table}\``));
      expect(query).toContain(`\`${column}\` <= '${cutoff}'`);
      expect(query).toMatch(/ limit 500$/);
    }
  });

  test("a full batch continues until one comes back short", async () => {
    const { db, queries } = database({ login_codes: [500, 500, 20] });
    const result = await cleanupAuthState(db, NOW);
    expect(result.deletedLoginCodes).toBe(1020);
    expect(queries.filter((q) => q.includes("`login_codes`"))).toHaveLength(3);
  });

  test("a large backlog stops at the batch cap", async () => {
    const { db, queries } = database({ qr_logins: Array(10).fill(500) });
    const result = await cleanupAuthState(db, NOW);
    expect(result.deletedRequests).toBe(2000);
    expect(queries.filter((q) => q.includes("`qr_logins`"))).toHaveLength(4);
  });
});
