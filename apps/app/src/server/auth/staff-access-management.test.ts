import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { activeStaffCodes, resetStaffAccess } from "./staff-login";
import { sealStaffCode } from "./staff-login-crypto";
import type { AuthContext } from "./session";
import type { TelegramManagementActor } from "./management";
import {
  createTelegramActor,
  type TelegramActor,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";
import { AuthorizationError } from "./errors";
import { staffResetAction } from "./staff";

type Row = Record<string, string | number | null | undefined>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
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
      const declared = step.rows ?? (step.row ? [step.row] : []);
      // A lock statement answers exactly the ids it names.
      const named = /`users`\.`id` in \(([^)]*)\)/.exec(body.query)?.[1];
      const ids = named
        ? named.split(", ").map((value) => value.replaceAll("'", ""))
        : [];
      const rows = ids.length
        ? declared.filter((row) => ids.includes(String(row.id)))
        : declared;
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((name) =>
              row[name] === null || row[name] === undefined
                ? null
                : String(row[name]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "staff-access-test" } },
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
const ownerDeviceId = "00000000-0000-4000-8000-000000000002";
const ownerSessionId = "00000000-0000-4000-8000-000000000003";
const staffId = "00000000-0000-4000-8000-000000000004";
const requestId = "00000000-0000-4000-8000-000000000005";
const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const auth: AuthContext = {
  userId: ownerId,
  deviceId: ownerDeviceId,
  sessionId: ownerSessionId,
  role: "super_admin",
  permissionVersion: 3,
};
const owner: Row = {
  id: ownerId,
  name: "Owner",
  phone: "+919987654321",
  email: null,
  role: "super_admin",
  status: "active",
  permission_version: 3,
  approved_by: ownerId,
  approved_at: iso(-10000),
};
const staff: Row = {
  id: staffId,
  name: "Operator",
  phone: "+919876543210",
  email: null,
  username: "operator",
  role: "staff",
  work_role_id: null,
  status: "active",
  permission_version: 2,
  approved_by: ownerId,
  approved_at: iso(-10000),
};
const ownerDevice: Row = {
  id: ownerDeviceId,
  user_id: ownerId,
  installation_id: "owner-installation-id",
  label: "Owner phone",
  platform: "android",
  user_agent: null,
  created_at: iso(-10000),
  last_seen_at: iso(),
  revoked_at: null,
};
const ownerSession: Row = {
  id: ownerSessionId,
  expires_at: iso(86_400_000),
  revoked_at: null,
  totp_verified_at: iso(-10000),
};
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const ownerSetting: Step = {
  query: /^select .* from `app_settings`/,
  row: { value: ownerId },
};
const ownerUser: Step = {
  query: new RegExp(`^select .* from \`users\`.*'${ownerId}'.*for update$`),
  // The owner setting resolves with the user lock.
  row: { ...owner, value: ownerId },
};
const targetUser: Step = {
  query: new RegExp(`^select .* from \`users\`.*'${staffId}'.*for update$`),
  row: staff,
};
/** One statement locks the owner and the target together, in id order. */
const usersLock: Step = {
  query: /^select .* from `users`.*for update$/,
  rows: [{ ...owner, value: ownerId }, staff],
};
const ownerDeviceLock: Step = {
  query: /^select .* from `devices`.*for update$/,
  row: ownerDevice,
};
const ownerSessionLock: Step = {
  query: /^select .* from `sessions`.*for update$/,
  row: ownerSession,
};
function audit(
  action: string,
  actorSource: string,
  actorId: string,
  subjectId: string,
): Step {
  return {
    query: /^insert into `management_events`/,
    changed: 1,
    inspect: (query) => {
      expect(query).toContain(`'${action}'`);
      expect(query).toContain(`'${actorSource}'`);
      expect(query).toContain(`'${actorId}'`);
      expect(query).toContain(`'${ownerId}'`);
      expect(query).toContain(`'${subjectId}'`);
    },
  };
}

const telegramEnv: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_GROUP_ID: "-1001234567890",
  TELEGRAM_WEBHOOK_SECRET: "fixed-test-secret".padEnd(32, "x"),
};
function telegramActor(actorId = 12345): TelegramActor {
  const createdAt = Date.now();
  const actor = createTelegramActor(
    telegramEnv,
    telegramEnv.TELEGRAM_WEBHOOK_SECRET,
    {
      updateId: 987654321,
      actorId,
      chatId: -1001234567890,
      chatType: "supergroup",
      messageTimestamp: Math.floor(createdAt / 1000),
    },
    createdAt,
  );
  if (!actor) throw new Error("actor_factory_failed");
  return actor;
}
function telegramManagementActor(
  actorId = 12345,
  nonce = crypto.randomUUID(),
): TelegramManagementActor {
  return {
    source: "telegram",
    env: telegramEnv,
    telegram: telegramActor(actorId),
    confirmationNonce: nonce,
  };
}
function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${sortedJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
function pendingAction(
  nonce: string,
  actorId = "12345",
  action = staffResetAction(staffId),
): Step[] {
  return [
    {
      query: /^select .* from `telegram_pending_actions`.*limit 1$/,
      row: {
        nonce,
        status: "pending",
        expires_at: iso(60_000),
        actor_id: actorId,
        group_id: telegramEnv.TELEGRAM_GROUP_ID,
        action_kind: action.kind,
        payload_json: sortedJson(action.payload),
      },
    },
    {
      query: /^update `telegram_pending_actions`/,
      changed: 1,
    },
  ];
}
function aclLock(enabled = 1): Step {
  return {
    query: /^select .* from `telegram_admins`.*for update$/,
    row: { telegram_id: "67890", enabled },
  };
}

async function codeRow(overrides: Row = {}): Promise<Row> {
  return {
    id: requestId,
    user_id: staffId,
    permission_version: 2,
    identifier_hash: "identifier-hash",
    budget_key: "budget-key",
    claim_secret_hash: "claim-secret-hash",
    installation_id: "installation-12345678",
    device_label: "Office browser",
    otp_hash: "otp-hash",
    encrypted_otp: await sealStaffCode("12345678", requestId, key),
    attempts: 0,
    created_at: iso(-1000),
    expires_at: iso(240_000),
    consumed_at: null,
    name: "Operator",
    username: "operator",
    ...overrides,
  };
}

describe("staff access management", () => {
  test("allowed Telegram administrator reads bounded active codes without TOTP", async () => {
    const row = await codeRow();
    const f = database([
      begin,
      ownerSetting,
      ownerUser,
      aclLock(),
      {
        query: /^select .* from `staff_logins` inner join `users`/,
        row,
        inspect: (query) => {
          expect(query).toContain("limit 51");
          expect(query).toContain("`users`.`permission_version`");
        },
      },
      {
        ...audit("staff.codes.reveal", "telegram", "67890", staffId),
        inspect: (query) => {
          expect(query).toContain("'staff.codes.reveal'");
          expect(query).toContain("'telegram'");
          expect(query).toContain("'67890'");
          expect(query).toContain(`'${ownerId}'`);
          expect(query).toContain(`'${staffId}'`);
          expect(query).not.toContain("12345678");
        },
      },
      commit,
    ]);
    const page = await activeStaffCodes(
      f.db,
      telegramManagementActor(67890),
      key,
    );
    expect(page.codes).toEqual([
      expect.objectContaining({
        requestId,
        userId: staffId,
        name: "Operator",
        username: "operator",
        code: "12345678",
      }),
    ]);
    expect(page.nextCursor).toBeNull();
    f.done();
  });

  test("owner reset revokes devices, sessions and codes with audit", async () => {
    const f = database([
      begin,
      usersLock,
      ownerDeviceLock,
      ownerSessionLock,
      { query: /^update `devices`/, changed: 2 },
      { query: /^update `sessions`/, changed: 1 },
      { query: /^update `staff_logins`/, changed: 1 },
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (query) => expect(query).toContain("`permission_version` = 3"),
      },
      audit("staff.reset", "session", ownerId, staffId),
      commit,
    ]);
    expect(await resetStaffAccess(f.db, auth, staffId)).toEqual({ ok: true });
    f.done();
  });

  test("allowed Telegram administrator resets staff access without a session", async () => {
    const nonce = crypto.randomUUID();
    const f = database([
      begin,
      ownerSetting,
      usersLock,
      aclLock(),
      aclLock(),
      ...pendingAction(nonce, "67890"),
      { query: /^update `devices`/, changed: 2 },
      { query: /^update `sessions`/, changed: 1 },
      { query: /^update `staff_logins`/, changed: 1 },
      { query: /^update `users`/, changed: 1 },
      audit("staff.reset", "telegram", "67890", staffId),
      commit,
    ]);
    expect(
      await resetStaffAccess(
        f.db,
        telegramManagementActor(67890, nonce),
        staffId,
      ),
    ).toEqual({ ok: true });
    f.done();
  });

  test("Telegram reset cannot target the owner login", async () => {
    const nonce = crypto.randomUUID();
    const f = database([
      begin,
      ownerSetting,
      ownerUser,
      ...pendingAction(nonce, "12345", staffResetAction(ownerId)),
      rollback,
    ]);
    await expect(
      resetStaffAccess(f.db, telegramManagementActor(12345, nonce), ownerId),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    f.done();
  });

  test("owner reset still requires recent TOTP proof", async () => {
    const f = database([
      begin,
      usersLock,
      ownerDeviceLock,
      {
        ...ownerSessionLock,
        row: { ...ownerSession, totp_verified_at: iso(-400_000) },
      },
      rollback,
    ]);
    await expect(resetStaffAccess(f.db, auth, staffId)).rejects.toMatchObject({
      code: "recent_totp_required",
    });
    f.done();
  });

  test("staff cannot read codes through the owner path", async () => {
    const staffAuth: AuthContext = {
      ...auth,
      userId: staffId,
      role: "staff",
    };
    const f = database([
      begin,
      {
        query: new RegExp(
          `^select .* from \`users\`.*'${staffId}'.*for update$`,
        ),
        row: staff,
      },
      {
        query: /^select .* from `devices`.*for update$/,
        row: { ...ownerDevice, id: ownerDeviceId, user_id: staffId },
      },
      ownerSessionLock,
      rollback,
    ]);
    await expect(activeStaffCodes(f.db, staffAuth, key)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    f.done();
  });
});
