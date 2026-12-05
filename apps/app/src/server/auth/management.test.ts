import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { managementMutation } from "./management";
import {
  createTelegramActor,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";
import { AuthorizationError } from "./errors";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  /** A statement that locks several rows at once, such as the user lock. */
  rows?: Row[];
  changed?: number;
  inspect?: (sql: string) => void;
};
/** A lock statement answers exactly the ids it names. */
function fixtureRows(step: Step, query: string): Row[] {
  const rows = step.rows ?? (step.row ? [step.row] : []);
  const named = /\`users\`\.\`id\` in \(([^)]*)\)/.exec(query)?.[1];
  if (!named) return rows;
  const ids = named.split(", ").map((value) => value.replaceAll("'", ""));
  return rows.filter((row) => ids.includes(String(row.id)));
}
function database(steps: Step[]) {
  let position = 0;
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
        throw new Error("invalid_fixture");
      const step = steps[position++];
      if (!step) throw new Error("unexpected_management_query");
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
            fields.map((field) =>
              row[field] == null ? null : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof fixture[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "management-test" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(position).toBe(steps.length),
  };
}

const ownerId = "00000000-0000-4000-8000-000000000001";
const staffId = "00000000-0000-4000-8000-000000000002";
const nonce = "00000000-0000-4000-8000-000000000003";
const env: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_GROUP_ID: "-1001234567890",
  TELEGRAM_WEBHOOK_SECRET: "fixture-secret".padEnd(32, "x"),
};
function telegramActor() {
  const actor = createTelegramActor(env, env.TELEGRAM_WEBHOOK_SECRET, {
    updateId: 23,
    actorId: 67890,
    chatId: -1001234567890,
    chatType: "supergroup",
    messageTimestamp: Math.floor(Date.now() / 1000),
  });
  if (!actor) throw new Error("invalid_test_actor");
  return actor;
}
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const acl: Step = {
  query: /from `telegram_admins`.*for update$/,
  row: { telegram_id: "67890", enabled: 1 },
};
function authority(): Step[] {
  return [
    begin,
    { query: /from `app_settings`/, row: { value: ownerId } },
    // One statement locks the owner and the target together, in id order.
    {
      query: /from `users`.*for update$/,
      rows: [
        {
          id: ownerId,
          role: "super_admin",
          status: "active",
          permission_version: 1,
        },
        {
          id: staffId,
          role: "staff",
          status: "active",
          permission_version: 1,
        },
      ],
    },
    acl,
  ];
}
const action = { kind: "staff.reset" as const, payload: { staffId } };
function consume(): Step[] {
  return [
    acl,
    {
      query: /from `telegram_pending_actions`/,
      row: {
        nonce,
        source_update_id: "22",
        actor_id: "67890",
        group_id: env.TELEGRAM_GROUP_ID ?? "",
        action_kind: action.kind,
        payload_json: JSON.stringify(action.payload),
        status: "pending",
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 240000).toISOString(),
        consumed_at: null,
        cancelled_at: null,
      },
    },
    { query: /^update `telegram_pending_actions`/, changed: 1 },
  ];
}

describe("shared management authority", () => {
  test("confirmed bot action and actual-actor audit commit together without app sessions or TOTP", async () => {
    const fixture = database([
      ...authority(),
      ...consume(),
      {
        query: /^insert into `management_events`/,
        inspect: (sql) => {
          expect(sql).toContain("'telegram'");
          expect(sql).toContain("'67890'");
          expect(sql).toContain(`'${staffId}'`);
          expect(sql).not.toContain("fixture-secret");
        },
      },
      commit,
    ]);
    const result = await managementMutation(
      fixture.db,
      {
        source: "telegram",
        env,
        telegram: telegramActor(),
        confirmationNonce: nonce,
      },
      action,
      async (_tx, current) => {
        expect(current).toMatchObject({
          actorId: "67890",
          actorReference: "telegram:67890",
          primaryOwner: false,
          ownerUserId: ownerId,
        });
        return { result: { ok: true }, subjectId: staffId };
      },
      staffId,
    );
    expect(result).toEqual({ ok: true });
    fixture.done();
  });
  test("missing confirmation cannot run a management write", async () => {
    const fixture = database([...authority(), rollback]);
    let writes = 0;
    await expect(
      managementMutation(
        fixture.db,
        { source: "telegram", env, telegram: telegramActor() },
        action,
        async () => {
          writes++;
          return { result: true, subjectId: staffId };
        },
        staffId,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(writes).toBe(0);
    fixture.done();
  });
  test("another Telegram administrator cannot change the bot allowlist", async () => {
    const fixture = database([...authority(), rollback]);
    await expect(
      managementMutation(
        fixture.db,
        {
          source: "telegram",
          env,
          telegram: telegramActor(),
          confirmationNonce: nonce,
        },
        { kind: "admin.add", payload: { telegramId: "12345678" } },
        async () => {
          throw new Error("unauthorized_callback_ran");
        },
        staffId,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    fixture.done();
  });
  test("domain failure rolls back confirmation consumption and writes no success audit", async () => {
    const fixture = database([...authority(), ...consume(), rollback]);
    await expect(
      managementMutation(
        fixture.db,
        {
          source: "telegram",
          env,
          telegram: telegramActor(),
          confirmationNonce: nonce,
        },
        action,
        async () => {
          throw new Error("domain_rejected");
        },
        staffId,
      ),
    ).rejects.toThrow("domain_rejected");
    fixture.done();
  });
});
