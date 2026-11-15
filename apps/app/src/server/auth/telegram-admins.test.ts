import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { AuthorizationError } from "./errors";
import {
  addTelegramAdmin,
  listTelegramAdmins,
  removeTelegramAdmin,
  telegramAdminAction,
} from "./telegram-admins";
import {
  createTelegramActor,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  changed?: number;
  inspect?: (query: string, body: unknown) => void;
};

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
      ) {
        throw new Error("invalid_telegram_admin_fixture");
      }
      const step = steps[position++];
      if (!step) throw new Error(`Unexpected query: ${body.query}`);
      if (body.query === "ROLLBACK" && !step.query.test(body.query)) {
        return Response.json(
          { rows: [], types: [], rowsAffected: 0 },
          { headers: { "TiDB-Session": "telegram-admin-test" } },
        );
      }
      expect(body.query).toMatch(step.query);
      step.inspect?.(body.query, body);
      const fields =
        /^select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      const rows = step.rows ?? (step.row ? [step.row] : []);
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((field) =>
              row[field] === null || row[field] === undefined
                ? null
                : String(row[field]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "telegram-admin-test" } },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(position).toBe(steps.length),
  };
}

const ownerId = "00000000-0000-4000-8000-000000000001";
const nonce = "00000000-0000-4000-8000-000000000003";
const env: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_GROUP_ID: "-1001234567890",
  TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret".padEnd(32, "x"),
};
const ownerRow: Row = {
  id: ownerId,
  name: "Owner",
  phone: "+919876543210",
  email: null,
  role: "super_admin",
  status: "active",
  permission_version: 1,
  approved_by: ownerId,
  approved_at: new Date().toISOString(),
};
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };

function botActor(actorId: number, updateId = 123) {
  const actor = createTelegramActor(env, env.TELEGRAM_WEBHOOK_SECRET, {
    updateId,
    actorId,
    chatId: -1001234567890,
    chatType: "supergroup",
    messageTimestamp: Math.floor(Date.now() / 1000),
  });
  if (!actor) throw new Error("test_telegram_actor_failed");
  return actor;
}

function telegramManagementActor(actorId: number, confirmationNonce?: string) {
  return {
    source: "telegram" as const,
    env,
    telegram: botActor(actorId),
    ...(confirmationNonce ? { confirmationNonce } : {}),
  };
}

function botAuthority(actorId: string, primaryAdmin = false): Step[] {
  return [
    begin,
    {
      query: /^select .* from `app_settings`.*limit 1$/,
      row: { value: ownerId },
    },
    {
      query: /^select .* from `users`.*for update$/,
      row: ownerRow,
    },
    ...(!primaryAdmin
      ? [
          {
            query: /^select .* from `telegram_admins`.*for update$/,
            row: { telegram_id: actorId, enabled: 1 },
          },
        ]
      : []),
  ];
}

function pendingRow(status = "pending"): Row {
  return {
    nonce,
    source_update_id: "12",
    actor_id: "12345",
    group_id: env.TELEGRAM_GROUP_ID ?? "",
    action_kind: "admin.remove",
    payload_json: JSON.stringify({ telegramId: "67890" }),
    status,
    created_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + 240_000).toISOString(),
    consumed_at: null,
    cancelled_at: null,
  };
}

function removeConfirmation(): Step[] {
  return [
    {
      query: /^select .* from `telegram_pending_actions`.*limit 1$/,
      row: pendingRow(),
    },
    {
      query: /^update `telegram_pending_actions`/,
      changed: 1,
      inspect: (query) => {
        expect(query).toContain(nonce);
      },
    },
  ];
}

describe("Telegram administrator management", () => {
  test("normalizes valid numeric IDs and excludes the configured primary owner", () => {
    expect(telegramAdminAction(env, 678901, true)).toEqual({
      kind: "admin.add",
      payload: { telegramId: "678901" },
    });
    expect(telegramAdminAction(env, "00012345678", false)).toEqual({
      kind: "admin.remove",
      payload: { telegramId: "12345678" },
    });
    expect(() => telegramAdminAction(env, "12345", true)).toThrow(
      AuthorizationError,
    );
    expect(() => telegramAdminAction(env, 9_007_199_254_740_992, true)).toThrow(
      AuthorizationError,
    );
  });

  test("an allowed non-primary administrator cannot list or change the allowlist", async () => {
    const listFixture = database([...botAuthority("67890"), rollback]);
    await expect(
      listTelegramAdmins(listFixture.db, telegramManagementActor(67890), env),
    ).rejects.toBeInstanceOf(AuthorizationError);
    listFixture.done();

    const writeFixture = database([...botAuthority("67890"), rollback]);
    await expect(
      addTelegramAdmin(
        writeFixture.db,
        telegramManagementActor(67890, nonce),
        env,
        "7654321",
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    writeFixture.done();
  });

  test("revocation cancels all pending proofs and commits the real-actor audit atomically", async () => {
    const target = "67890";
    const fixture = database([
      ...botAuthority("12345", true),
      ...removeConfirmation(),
      {
        query: /^select .* from `telegram_admins`.*for update$/,
        row: { telegram_id: target, enabled: 1 },
      },
      {
        query: /^update `telegram_admins`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain(target);
        },
      },
      {
        query: /^update `telegram_pending_actions`/,
        changed: 3,
        inspect: (query) => {
          expect(query).toContain(target);
          expect(query).toContain("pending");
          expect(query).toContain("cancelled");
        },
      },
      {
        query: /^insert into `management_events`/,
        inspect: (query) => {
          for (const expected of [
            "telegram",
            "12345",
            ownerId,
            "admin.remove",
            target,
          ]) {
            expect(query).toContain(expected);
          }
        },
      },
      commit,
    ]);
    await expect(
      removeTelegramAdmin(
        fixture.db,
        telegramManagementActor(12345, nonce),
        env,
        target,
      ),
    ).resolves.toEqual({ ok: true });
    fixture.done();

    const replay = database([
      ...botAuthority("12345", true),
      {
        query: /^select .* from `telegram_pending_actions`.*limit 1$/,
        row: pendingRow("cancelled"),
      },
      rollback,
    ]);
    await expect(
      removeTelegramAdmin(
        replay.db,
        telegramManagementActor(12345, nonce),
        env,
        target,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    replay.done();
  });
});
