import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { cleanupAuthState } from "./auth-maintenance";

function database(nonces: string[]) {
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
        const proposals = query.includes("from `telegram_pending_actions`");
        return Response.json(
          {
            rows: proposals ? nonces.map((nonce) => [nonce]) : [],
            types: [{ name: proposals ? "nonce" : "id", type: "VARCHAR" }],
            rowsAffected: 0,
          },
          { headers: { "TiDB-Session": "auth-maintenance-test" } },
        );
      }
      expect(query).toMatch(/^delete from `telegram_pending_actions` where /);
      return Response.json(
        { rows: [], types: [], rowsAffected: nonces.length },
        { headers: { "TiDB-Session": "auth-maintenance-test" } },
      );
    },
  });
  return { db: drizzle({ client }), queries };
}

describe("bounded authentication maintenance", () => {
  test("deletes only the selected expired proposal batch and rechecks the cutoff", async () => {
    const nonces = Array.from(
      { length: 100 },
      (_, index) =>
        `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    );
    const fixture = database(nonces);
    const result = await cleanupAuthState(
      fixture.db,
      new Date("2026-11-07T12:00:00.000Z"),
    );
    expect(result.deletedTelegramActions).toBe(100);
    const selection = fixture.queries.find(
      (query) =>
        query.startsWith("select ") &&
        query.includes("`telegram_pending_actions`"),
    );
    const deletion = fixture.queries.find((query) =>
      query.startsWith("delete "),
    );
    expect(selection).toContain("`expires_at` <= '2026-11-07T11:45:00.000Z'");
    expect(deletion).toContain("`expires_at` <= '2026-11-07T11:45:00.000Z'");
    expect(deletion).toContain("`nonce` in (");
    for (const nonce of nonces) expect(deletion).toContain(nonce);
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
      deletedRequests: 0,
      deletedWindows: 0,
      deletedTelegramActions: 0,
    });
    expect(fixture.queries).toHaveLength(4);
    expect(fixture.queries.every((query) => query.startsWith("select "))).toBe(
      true,
    );
  });
});
