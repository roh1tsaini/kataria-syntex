import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  ownerSetupBudgetKey,
  ownerSetupCodeHash,
  startOwnerSetupInTx,
} from "./owner-setup";
import { AuthFlowError } from "./errors";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  changed?: number;
  inspect?: (query: string) => void;
};
function fixtureRows(step: Step, query: string): Row[] {
  const rows = step.rows ?? (step.row ? [step.row] : []);
  const named = /`users`\.`id` in \(([^)]*)\)/.exec(query)?.[1];
  if (!named) return rows;
  const ids = named.split(", ").map((value) => value.replaceAll("'", ""));
  return rows.filter((row) => ids.includes(String(row.id)));
}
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
      const fixture = fixtureRows(step, body.query);
      const fields =
        /^select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        {
          rows: fixture.map((row) =>
            fields.map((name) =>
              row[name] == null ? null : String(row[name]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof fixture[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "owner-setup-test" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(cursor).toBe(steps.length),
  };
}

const now = Date.now();
const iso = (delta = 0) => new Date(now + delta).toISOString();
const ownerId = "00000000-0000-4000-8000-000000000001";
const begin: Step = { query: /^BEGIN$/i };
const commit: Step = { query: /^COMMIT$/i };
const rollback: Step = { query: /^ROLLBACK$/i };

describe("owner setup", () => {
  test("creates a pending owner on an empty database and mints a hashed setup code", async () => {
    let insertSql = "";
    const fixture = database([
      begin,
      { query: /^insert into `app_settings`/, changed: 0 },
      {
        query: /from `app_settings`.*for update$/,
        row: { key: "super_admin_user_id", value: "", updated_at: iso() },
      },
      { query: /^select `id` from `users`.*limit 1$/ },
      {
        query: /^insert into `users`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("+919876543210");
          expect(sql).toContain("'pending'");
          expect(sql).toContain("'Owner'");
        },
      },
      { query: /^update `app_settings` set `value`/, changed: 1 },
      { query: /^update `login_codes` set/, changed: 0 },
      {
        query: /^insert into `login_codes`/,
        changed: 1,
        inspect: (sql) => {
          insertSql = sql;
          expect(sql).toContain("setup-code:");
        },
      },
      commit,
    ]);
    const result = await fixture.db.transaction((tx) =>
      startOwnerSetupInTx(tx, "9876543210"),
    );
    expect(result.code).toMatch(/^\d{8}$/);
    expect(Date.parse(result.expiresAt) - Date.now()).toBeGreaterThan(295_000);
    expect(insertSql).not.toContain(result.code);
    expect(insertSql).toContain(", 0, '");
    fixture.done();
  });

  test("refuses setup when any user already exists", async () => {
    const fixture = database([
      begin,
      { query: /^insert into `app_settings`/, changed: 0 },
      {
        query: /from `app_settings`.*for update$/,
        row: { key: "super_admin_user_id", value: "", updated_at: iso() },
      },
      {
        query: /^select `id` from `users`.*limit 1$/,
        row: { id: "00000000-0000-4000-8000-000000000099" },
      },
      rollback,
    ]);
    await expect(
      fixture.db.transaction((tx) => startOwnerSetupInTx(tx, "+919876543210")),
    ).rejects.toBeInstanceOf(AuthFlowError);
    fixture.done();
  });

  test("reissues only for the same pending owner and mobile number", async () => {
    const fixture = database([
      begin,
      { query: /^insert into `app_settings`/, changed: 0 },
      {
        query: /from `app_settings`.*for update$/,
        row: { key: "super_admin_user_id", value: ownerId, updated_at: iso() },
      },
      {
        query: /from `users`.*for update$/,
        row: {
          id: ownerId,
          name: "Owner",
          phone: "+919876543210",
          email: null,
          status: "pending",
          auth_version: 1,
          created_at: iso(-10000),
        },
      },
      { query: /^update `login_codes` set/, changed: 1 },
      { query: /^insert into `login_codes`/, changed: 1 },
      commit,
    ]);
    const result = await fixture.db.transaction((tx) =>
      startOwnerSetupInTx(tx, "9876543210"),
    );
    expect(result.code).toMatch(/^\d{8}$/);
    fixture.done();
  });

  test("setup code hashes bind the setup row and owner", async () => {
    const first = await ownerSetupCodeHash("setup-1", ownerId, "12345678");
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(first).not.toBe(
      await ownerSetupCodeHash("setup-2", ownerId, "12345678"),
    );
    expect(ownerSetupBudgetKey(ownerId)).toBe(`setup-code:${ownerId}`);
  });
});
