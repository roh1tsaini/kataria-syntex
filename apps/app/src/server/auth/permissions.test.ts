import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { AuthContext } from "./session";
import { AuthorizationError, businessTransaction } from "./permissions";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  changed?: number;
  inspect?: (query: string) => void;
};
function database(steps: Step[]) {
  let cursor = 0;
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
        throw new Error("invalid_fixture_query");
      const step = steps[cursor++];
      if (!step) throw new Error("unexpected_fixture_statement");
      expect(body.query).toMatch(step.query);
      step.inspect?.(body.query);
      const fields =
        /^select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        {
          rows: step.row
            ? [
                fields.map((name) =>
                  step.row?.[name] == null ? null : String(step.row[name]),
                ),
              ]
            : [],
          types: fields.map((name) => ({
            name,
            type: typeof step.row?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "permissions-test" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}

const now = new Date().toISOString();
const auth: AuthContext = {
  userId: "user-1",
  deviceId: "device-1",
  sessionId: "session-1",
  authVersion: 2,
};
const begin: Step = { query: /^BEGIN$/i };
const commit: Step = { query: /^COMMIT$/i };
const rollback: Step = { query: /^ROLLBACK$/i };
const userLock = (overrides: Row = {}): Step => ({
  query: /from `users`.*for update$/,
  row: { id: "user-1", status: "active", auth_version: 2, ...overrides },
});
const deviceLock: Step = {
  query: /from `devices`.*for update$/,
  row: { id: "device-1", revoked_at: null, last_seen_at: now },
};
const sessionLock: Step = {
  query: /from `sessions`.*for update$/,
  row: { id: "session-1", revoked_at: null, expires_at: null },
};

describe("business write authority", () => {
  test("an active user, device, session and matching authVersion can write", async () => {
    const fixture = database([
      begin,
      userLock(),
      deviceLock,
      sessionLock,
      commit,
    ]);
    const result = await businessTransaction(fixture.db, auth, async () => {
      return "saved";
    });
    expect(result).toBe("saved");
    fixture.done();
  });

  test("a stale authVersion is rejected and rolls back", async () => {
    const fixture = database([
      begin,
      userLock({ auth_version: 3 }),
      deviceLock,
      sessionLock,
      rollback,
    ]);
    await expect(
      businessTransaction(fixture.db, auth, async () => "never"),
    ).rejects.toBeInstanceOf(AuthorizationError);
    fixture.done();
  });

  test("a disabled user is rejected", async () => {
    const fixture = database([
      begin,
      userLock({ status: "disabled" }),
      deviceLock,
      sessionLock,
      rollback,
    ]);
    await expect(
      businessTransaction(fixture.db, auth, async () => "never"),
    ).rejects.toBeInstanceOf(AuthorizationError);
    fixture.done();
  });
});
