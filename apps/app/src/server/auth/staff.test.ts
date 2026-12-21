import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { AuthContext } from "./session";
import {
  createUser,
  getUser,
  listUsers,
  resetUserAccess,
  revokeOwnDevice,
  updateUser,
  userCreateAction,
  userResetAction,
  userUpdateAction,
  deviceRevokeAction,
} from "./staff";
import { AuthFlowError } from "./errors";
import type { TelegramManagementActor } from "./management";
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
              row[name] === null || row[name] === undefined
                ? null
                : String(row[name]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof fixture[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "staff-test-session" } },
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
const userId = "00000000-0000-4000-8000-000000000002";
const authDeviceId = "00000000-0000-4000-8000-000000000011";
const authSessionId = "00000000-0000-4000-8000-000000000012";
const targetDeviceId = "00000000-0000-4000-8000-000000000013";
const nonce = "00000000-0000-4000-8000-000000000020";
const env: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_WEBHOOK_SECRET: "staff-test-secret".padEnd(32, "x"),
};
function telegramActor() {
  const actor = createTelegramActor(env, env.TELEGRAM_WEBHOOK_SECRET, {
    updateId: 91,
    actorId: 12345,
    chatId: 12345,
    chatType: "private",
    messageTimestamp: Math.floor(Date.now() / 1000),
  });
  if (!actor) throw new Error("actor_factory_failed");
  return actor;
}
const managementActor = (
  confirmationNonce = nonce,
): TelegramManagementActor => ({
  source: "telegram",
  env,
  telegram: telegramActor(),
  confirmationNonce,
});
const begin: Step = { query: /^BEGIN$/i };
const commit: Step = { query: /^COMMIT$/i };
const rollback: Step = { query: /^ROLLBACK$/i };
const user: Row = {
  id: userId,
  name: "Ravi",
  phone: "+919876543210",
  email: null,
  status: "active",
  auth_version: 2,
  created_at: iso(-10000),
};
const auth: AuthContext = {
  userId,
  deviceId: authDeviceId,
  sessionId: authSessionId,
  authVersion: 2,
};
function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, sortJson(item)]),
    );
  }
  return value;
}
function pendingAction(action: { kind: string; payload: unknown }): Step[] {
  return [
    {
      query: /from `telegram_pending_actions`.*limit 1$/,
      row: {
        nonce,
        source_update_id: "90",
        actor_id: "12345",
        chat_id: "12345",
        action_kind: action.kind,
        payload_json: JSON.stringify(sortJson(action.payload)),
        status: "pending",
        created_at: iso(-1000),
        expires_at: iso(240_000),
        consumed_at: null,
        cancelled_at: null,
      },
    },
    { query: /^update `telegram_pending_actions`/, changed: 1 },
  ];
}

describe("user management actions", () => {
  test("builders use clean user action kinds without username or work role fields", () => {
    expect(
      userCreateAction({ name: "Ravi", phone: "+919876543210", email: null }),
    ).toEqual({
      kind: "user.create",
      payload: { input: { name: "Ravi", phone: "+919876543210", email: null } },
    });
    expect(userUpdateAction(userId, { name: "Ravi Kumar" })).toEqual({
      kind: "user.update",
      payload: { userId, input: { name: "Ravi Kumar" } },
    });
    expect(userResetAction(userId)).toEqual({
      kind: "user.reset",
      payload: { userId },
    });
    expect(deviceRevokeAction(userId, targetDeviceId)).toEqual({
      kind: "device.revoke",
      payload: { userId, deviceId: targetDeviceId },
    });
  });

  test("lists users with their public auth profile shape", async () => {
    const fixture = database([
      {
        query: /^select .* from `users`.*limit 51$/,
        rows: [user],
      },
    ]);
    expect(await listUsers(fixture.db)).toEqual({
      users: [
        {
          id: userId,
          name: "Ravi",
          phone: "+919876543210",
          email: null,
          status: "active",
          authVersion: 2,
          createdAt: iso(-10000),
        },
      ],
      nextCursor: null,
    });
    fixture.done();
  });

  test("getUser resolves mobile, email and id, and rejects username-like input", async () => {
    const fixture = database([
      { query: /from `users`.*limit 1$/, row: user },
      { query: /from `users`.*limit 1$/, row: user },
      { query: /from `users`.*limit 1$/, row: user },
    ]);
    expect((await getUser(fixture.db, "9876543210")).id).toBe(userId);
    expect((await getUser(fixture.db, "ravi@example.com")).id).toBe(userId);
    expect((await getUser(fixture.db, userId)).id).toBe(userId);
    await expect(getUser(fixture.db, "ravi.username")).rejects.toMatchObject({
      code: "invalid_identifier",
    });
    fixture.done();
  });

  test("disabling a user bumps authVersion, revokes devices/sessions and consumes codes", async () => {
    const input = { status: "disabled" as const };
    const fixture = database([
      begin,
      { query: /from `users`.*for update$/, row: user },
      ...pendingAction({
        kind: "user.update",
        payload: { userId, input },
      }),
      {
        query: /^update `users` set/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`auth_version` = 3");
          expect(sql).toContain("`status` = 'disabled'");
        },
      },
      { query: /^update `login_codes` set/, changed: 1 },
      { query: /^update `devices` set/, changed: 1 },
      { query: /^update `sessions` set/, changed: 1 },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'user.update'");
          expect(sql).toContain("'12345'");
        },
      },
      commit,
    ]);
    expect(
      await updateUser(fixture.db, managementActor(), userId, input),
    ).toEqual({ ok: true });
    fixture.done();
  });

  test("creating a user is refused until the owner is set up", async () => {
    const input = {
      name: "Ravi",
      phone: "+919876543210",
      email: null,
    };
    const fixture = database([
      begin,
      ...pendingAction(userCreateAction(input)),
      { query: /from `app_settings`.*limit 1$/ },
      rollback,
    ]);
    await expect(
      createUser(fixture.db, managementActor(), input),
    ).rejects.toMatchObject({ code: "auth_not_ready" });
    fixture.done();
  });

  test("resetting a user bumps authVersion and revokes all access", async () => {
    const fixture = database([
      begin,
      { query: /from `users`.*for update$/, row: user },
      ...pendingAction({ kind: "user.reset", payload: { userId } }),
      {
        query: /^update `users` set/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`auth_version` = 3"),
      },
      { query: /^update `devices` set/, changed: 1 },
      { query: /^update `sessions` set/, changed: 1 },
      { query: /^update `login_codes` set/, changed: 1 },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("'user.reset'"),
      },
      commit,
    ]);
    expect(
      await resetUserAccess(fixture.db, managementActor(), userId),
    ).toEqual({ ok: true });
    fixture.done();
  });
});

describe("self-service device revocation", () => {
  test("any active user can revoke their own device without owner proof", async () => {
    const fixture = database([
      begin,
      { query: /from `users`.*for update$/, row: user },
      {
        query: /from `devices`.*for update$/,
        rows: [
          {
            id: authDeviceId,
            user_id: userId,
            installation_id: "install-1",
            label: "Browser",
            platform: "web",
            user_agent: null,
            created_at: iso(-10000),
            last_seen_at: iso(),
            revoked_at: null,
          },
          {
            id: targetDeviceId,
            user_id: userId,
            installation_id: "install-2",
            label: "Phone",
            platform: "android",
            user_agent: null,
            created_at: iso(-10000),
            last_seen_at: iso(),
            revoked_at: null,
          },
        ],
      },
      {
        query: /from `sessions`.*for update$/,
        row: { id: authSessionId, expires_at: null, revoked_at: null },
      },
      {
        query: /^update `users` set/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`auth_version` = 3");
        },
      },
      {
        query: /^update `devices` set `revoked_at`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain(targetDeviceId),
      },
      { query: /^update `sessions` set `revoked_at`/, changed: 1 },
      {
        query: /^update `login_codes` set/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain(`\`user_id\` = '${userId}'`);
          expect(sql).toContain("`installation_id` = 'install-2'");
          expect(sql).toContain("`consumed_at` is null");
        },
      },
      commit,
    ]);
    expect(await revokeOwnDevice(fixture.db, auth, targetDeviceId)).toEqual({
      ok: true,
      revokedCurrent: false,
    });
    fixture.done();
  });

  test("a device belonging to another account is refused", async () => {
    const fixture = database([
      begin,
      { query: /from `users`.*for update$/, row: user },
      {
        query: /from `devices`.*for update$/,
        rows: [
          {
            id: authDeviceId,
            user_id: userId,
            installation_id: "install-1",
            label: "Browser",
            platform: "web",
            user_agent: null,
            created_at: iso(-10000),
            last_seen_at: iso(),
            revoked_at: null,
          },
          {
            id: targetDeviceId,
            user_id: ownerId,
            installation_id: "install-other",
            label: "Other",
            platform: "web",
            user_agent: null,
            created_at: iso(-10000),
            last_seen_at: iso(),
            revoked_at: null,
          },
        ],
      },
      {
        query: /from `sessions`.*for update$/,
        row: { id: authSessionId, expires_at: null, revoked_at: null },
      },
      rollback,
    ]);
    await expect(
      revokeOwnDevice(fixture.db, auth, targetDeviceId),
    ).rejects.toBeInstanceOf(AuthFlowError);
    fixture.done();
  });
});
