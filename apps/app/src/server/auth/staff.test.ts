import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { AuthContext, DeviceMeta } from "./session";
import {
  createStaff,
  listStaff,
  revokeDevice,
  staffCreateAction,
  staffDeviceRevokeAction,
  staffResetAction,
  staffUpdateAction,
  updateStaff,
} from "./staff";
import type { TelegramActionInput } from "../db/telegram-admin";
import type { UpdateStaffInput } from "@kataria-syntex/shared/auth";
import type { TelegramManagementActor } from "./management";
import {
  createTelegramActor,
  type TelegramActor,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";
import { AuthorizationError } from "./errors";

type Row = Record<string, string | number | null | undefined>;
type Step = {
  query: RegExp;
  row?: Row;
  /** A statement that locks several rows at once, such as the user lock. */
  rows?: Row[];
  changed?: number;
  fail?: boolean;
  error?: { code: string; message: string };
  inspect?: (query: string) => void;
};
/** A lock statement answers exactly the ids it names. */
function fixtureRows(step: Step, query: string): Row[] {
  const rows = step.rows ?? (step.row ? [step.row] : []);
  const named = /`users`\.`id` in \(([^)]*)\)/.exec(query)?.[1];
  if (!named) return rows;
  const ids = named.split(", ").map((value) => value.replaceAll("'", ""));
  return rows.filter((row) => ids.includes(String(row.id)));
}
function database(steps: Step[]) {
  let cursor = 0;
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
        throw new Error("invalid_fixture_query");
      queries.push(body.query);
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
      const error =
        step.error ??
        (step.fail ? { code: "1105", message: "fixture failure" } : null);
      return Response.json(
        error ?? {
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
        {
          status: error ? 400 : 200,
          headers: { "TiDB-Session": "qr-test-session" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    queries,
    done: () => expect(cursor).toBe(steps.length),
  };
}
const now = Date.now();
const iso = (delta = 0) => new Date(now + delta).toISOString();
const ownerId = "00000000-0000-4000-8000-000000000001";
const ownerDeviceId = "00000000-0000-4000-8000-000000000002";
const ownerSessionId = "00000000-0000-4000-8000-000000000003";
const staffId = "00000000-0000-4000-8000-000000000004";
const staffDeviceId = "00000000-0000-4000-8000-000000000005";
const staffSessionId = "00000000-0000-4000-8000-000000000006";
const workRoleId = "00000000-0000-4000-8000-000000000010";
const roleAuthorId = "00000000-0000-4000-8000-000000000011";
const auth: AuthContext = {
  userId: ownerId,
  deviceId: ownerDeviceId,
  sessionId: ownerSessionId,
  role: "super_admin",
  permissionVersion: 3,
};
const staffAuth: AuthContext = {
  userId: staffId,
  deviceId: staffDeviceId,
  sessionId: staffSessionId,
  role: "staff",
  permissionVersion: 5,
};
const meta: DeviceMeta = {
  label: "Staff phone",
  platform: "android",
  installationId: "staff-installation-id",
};
const workRole: Row = {
  id: workRoleId,
  name: "Operator",
  name_key: "operator",
  permissions: JSON.stringify(["stock.view"]),
  all_work_permissions: 0,
  version: 1,
  created_at: iso(-10000),
  updated_at: iso(-10000),
  created_by: roleAuthorId,
  updated_by: roleAuthorId,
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
  name: "Staff",
  phone: "+919876543210",
  email: null,
  username: "staff.name",
  role: "staff",
  work_role_id: workRoleId,
  status: "active",
  permission_version: 5,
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
const staffDevice: Row = {
  id: staffDeviceId,
  user_id: staffId,
  installation_id: meta.installationId ?? null,
  label: meta.label,
  platform: meta.platform,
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
const staffSession: Row = {
  id: staffSessionId,
  expires_at: iso(86_400_000),
  revoked_at: null,
  totp_verified_at: null,
};
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const ownerSetting: Step = {
  query: /^select .* from `app_settings`/,
  row: { value: ownerId },
};
/** The multi-row user lock: one statement names every id it locks. */
const usersLock = /^select .* from `users`.*for update$/;
const ownerUser: Step = {
  query: new RegExp(`^select .* from \`users\`.*'${ownerId}'.*for update$`),
  // The owner setting resolves with the user lock.
  row: { ...owner, value: ownerId },
};
const targetUser: Step = {
  query: new RegExp(`^select .* from \`users\`.*'${staffId}'.*for update$`),
  row: staff,
};
/** A staff edit re-reads the two identity columns the authority lock does not carry. */
const identityRead: Step = {
  query: /^select .* from `users`.*limit 1$/,
  row: { username: "staff.name", work_role_id: workRoleId },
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
  actorSource = "session",
  actorId = ownerId,
  subjectId?: string,
): Step {
  return {
    query: /^insert into `management_events`/,
    changed: 1,
    inspect: (query) => {
      expect(query).toContain(`'${action}'`);
      expect(query).toContain(`'${actorSource}'`);
      expect(query).toContain(`'${actorId}'`);
      expect(query).toContain(`'${ownerId}'`);
      if (subjectId) expect(query).toContain(`'${subjectId}'`);
    },
  };
}
function authority(
  actor = owner,
  target = staff,
  session = ownerSession,
): Step[] {
  return [
    begin,
    // One statement locks the owner and the target together, in id order, and
    // carries the owner setting the super admin check compares.
    { query: usersLock, rows: [{ ...actor, value: ownerId }, target] },
    ownerDeviceLock,
    { ...ownerSessionLock, row: session },
  ];
}
function createAuthority(roleRow: Row | null = workRole): Step[] {
  return [
    begin,
    ownerUser,
    ownerDeviceLock,
    ownerSessionLock,
    {
      query: /^select .* from `work_roles`.*for update$/,
      ...(roleRow ? { row: roleRow } : {}),
      inspect: (query) => expect(query).toContain(workRoleId),
    },
  ];
}
const otherRoleId = "00000000-0000-4000-8000-000000000012";
function workRoleLock(id: string = workRoleId): Step {
  return {
    query: /^select .* from `work_roles`.*for update$/,
    row: { ...workRole, id },
    inspect: (query) => expect(query).toContain(id),
  };
}

const telegramEnv: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_GROUP_ID: "-1001234567890",
  TELEGRAM_WEBHOOK_SECRET: "fixed-test-secret".padEnd(32, "x"),
};
function telegramActor(actorId = 12345, updateId = 987654321): TelegramActor {
  const createdAt = Date.now();
  const actor = createTelegramActor(
    telegramEnv,
    telegramEnv.TELEGRAM_WEBHOOK_SECRET,
    {
      updateId,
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
  confirmation: boolean,
  actorId = 12345,
): TelegramManagementActor {
  return {
    source: "telegram",
    env: telegramEnv,
    telegram: telegramActor(actorId),
    ...(confirmation ? { confirmationNonce: crypto.randomUUID() } : {}),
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
  action: TelegramActionInput,
  actorId = "12345",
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
      inspect: (query) => expect(query).toContain(`'${nonce}'`),
    },
  ];
}
function aclLock(enabled = 1): Step {
  return {
    query: /^select .* from `telegram_admins`.*for update$/,
    row: { telegram_id: "67890", enabled },
  };
}
const telegramOwnerSetting: Step = ownerSetting;
/** The Telegram paths lock the configured owner and the target together. */
const telegramUsersLock: Step = { query: usersLock, rows: [owner, staff] };

describe("staff management authority", () => {
  test("assigning a work role advances permissions and records the app actor", async () => {
    const f = database([
      ...authority(),
      identityRead,
      workRoleLock(otherRoleId),
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("`permission_version` = 6");
          expect(query).toContain(`\`work_role_id\` = '${otherRoleId}'`);
          expect(query).toContain("`role` = 'staff'");
          expect(query).toContain(`\`approved_by\` = '${ownerId}'`);
        },
      },
      audit("staff.update", "session", ownerId, staffId),
      commit,
    ]);
    expect(
      await updateStaff(f.db, auth, staffId, { workRoleId: otherRoleId }),
    ).toEqual({ ok: true });
    f.done();
  });
  test("a name-only edit keeps the permission version so live codes stay valid", async () => {
    const f = database([
      ...authority(),
      identityRead,
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("`name` = 'Rohit Verma'");
          expect(query).toContain("`permission_version` = 5");
          expect(query).not.toContain("`permission_version` = 6");
        },
      },
      audit("staff.update", "session", ownerId, staffId),
      commit,
    ]);
    expect(
      await updateStaff(f.db, auth, staffId, { name: "Rohit Verma" }),
    ).toEqual({ ok: true });
    f.done();
  });
  test("resaving an unchanged full form keeps the permission version", async () => {
    const f = database([
      ...authority(),
      identityRead,
      workRoleLock(),
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (query) => expect(query).toContain("`permission_version` = 5"),
      },
      audit("staff.update", "session", ownerId, staffId),
      commit,
    ]);
    expect(
      await updateStaff(f.db, auth, staffId, {
        name: "Staff",
        username: "staff.name",
        phone: "+919876543210",
        email: null,
        workRoleId,
      }),
    ).toEqual({ ok: true });
    f.done();
  });
  test.each([
    { label: "a new username", input: { username: "other.name" } },
    { label: "a new phone", input: { phone: "+919812345678" } },
    { label: "a new email", input: { email: "new@example.com" } },
    {
      label: "a different work role",
      input: { workRoleId: otherRoleId },
      before: [workRoleLock(otherRoleId)],
    },
    {
      label: "a disabled account",
      input: { status: "disabled" },
      after: [
        { query: /^update `devices`/, changed: 1 },
        { query: /^update `sessions`/, changed: 1 },
      ],
    },
  ] as {
    label: string;
    input: UpdateStaffInput;
    before?: Step[];
    after?: Step[];
  }[])(
    "$label still retires live codes by advancing permissions",
    async ({ input, before = [], after = [] }) => {
      const f = database([
        ...authority(),
        identityRead,
        ...before,
        {
          query: /^update `users`/,
          changed: 1,
          inspect: (query) =>
            expect(query).toContain("`permission_version` = 6"),
        },
        ...after,
        audit("staff.update", "session", ownerId, staffId),
        commit,
      ]);
      expect(await updateStaff(f.db, auth, staffId, input)).toEqual({
        ok: true,
      });
      f.done();
    },
  );
  test("clearing a stored email still advances permissions", async () => {
    const f = database([
      ...authority(owner, { ...staff, email: "old@example.com" }),
      identityRead,
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("`email` = null");
          expect(query).toContain("`permission_version` = 6");
        },
      },
      audit("staff.update", "session", ownerId, staffId),
      commit,
    ]);
    expect(await updateStaff(f.db, auth, staffId, { email: null })).toEqual({
      ok: true,
    });
    f.done();
  });
  test("disabling retires devices and sessions in the same transaction", async () => {
    const f = database([
      ...authority(),
      identityRead,
      { query: /^update `users`/, changed: 1 },
      { query: /^update `devices`/, changed: 1 },
      { query: /^update `sessions`/, changed: 1 },
      audit("staff.update", "session", ownerId, staffId),
      commit,
    ]);
    await updateStaff(f.db, auth, staffId, { status: "disabled" });
    f.done();
  });
  test("an unknown work role prevents assignment", async () => {
    const f = database([
      ...authority(),
      identityRead,
      { query: /^select .* from `work_roles`.*for update$/ },
      rollback,
    ]);
    await expect(
      updateStaff(f.db, auth, staffId, {
        workRoleId: "00000000-0000-4000-8000-000000000099",
      }),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    f.done();
  });
  test("a malformed work-role id is rejected before any transaction", async () => {
    const f = database([]);
    await expect(
      updateStaff(f.db, auth, staffId, { workRoleId: "not-a-role" }),
    ).rejects.toMatchObject({ code: "invalid_request", status: 400 });
    f.done();
  });
  test("duplicate pending identity is not activated through staff creation", async () => {
    const f = database([
      ...createAuthority(),
      {
        query: /^insert into `users`/,
        error: { code: "1062", message: "Duplicate entry" },
      },
      rollback,
    ]);
    await expect(
      createStaff(f.db, auth, {
        name: "Staff",
        username: "staff.name",
        phone: String(staff.phone),
        workRoleId,
      }),
    ).rejects.toMatchObject({ code: "invalid_request", status: 409 });
    f.done();
  });
  test("private creation assigns the staff role, chosen work role and owner provenance", async () => {
    const f = database([
      ...createAuthority(),
      {
        query: /^insert into `users`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("`username`");
          expect(query).toContain("`phone`");
          expect(query).toContain("`email`");
          expect(query).toContain("`work_role_id`");
          expect(query).toContain(`'${workRoleId}'`);
          expect(query).toContain("'staff'");
          expect(query).toContain(`'${ownerId}'`);
        },
      },
      audit("staff.create", "session", ownerId),
      commit,
    ]);
    const result = await createStaff(f.db, auth, {
      name: "  Staff  ",
      username: " Staff.Name ",
      phone: "09876543210",
      email: " Staff@Example.COM ",
      workRoleId,
    });
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/);
    f.done();
  });
  test("duplicate identity updates fail atomically", async () => {
    const f = database([
      ...authority(),
      identityRead,
      {
        query: /^update `users`/,
        error: { code: "1062", message: "Duplicate entry" },
      },
      rollback,
    ]);
    await expect(
      updateStaff(f.db, auth, staffId, { username: "another.name" }),
    ).rejects.toMatchObject({ code: "invalid_request", status: 409 });
    f.done();
  });
  test("staff listing includes disabled named accounts with their role", async () => {
    const f = database([
      ownerSetting,
      {
        query: /^select .* from `users` left join `work_roles`/,
        row: { ...staff, status: "disabled", work_role_name: "Operator" },
        inspect: (query) => {
          expect(query).toContain("`users`.`role` = 'staff'");
          expect(query).toContain("is not null");
        },
      },
    ]);
    const result = await listStaff(f.db);
    expect(result.staff).toEqual([
      expect.objectContaining({
        id: staffId,
        name: "Staff",
        phone: "+919876543210",
        username: "staff.name",
        role: "staff",
        workRoleId,
        workRoleName: "Operator",
        status: "disabled",
      }),
    ]);
    f.done();
  });
  test("staff listing keeps no-role staff without granting work access", async () => {
    const f = database([
      ownerSetting,
      {
        query: /^select .* from `users` left join `work_roles`/,
        row: { ...staff, work_role_id: null },
      },
    ]);
    const result = await listStaff(f.db);
    expect(result.staff).toEqual([
      expect.objectContaining({
        id: staffId,
        role: "staff",
        workRoleId: null,
        workRoleName: null,
      }),
    ]);
    f.done();
  });
  test("stale owner proof prevents modification", async () => {
    const f = database([
      ...authority(owner, staff, {
        ...ownerSession,
        totp_verified_at: iso(-400000),
      }),
      rollback,
    ]);
    await expect(
      updateStaff(f.db, auth, staffId, { workRoleId }),
    ).rejects.toMatchObject({ code: "recent_totp_required" });
    f.done();
  });
  test("owner account cannot be modified through staff", async () => {
    const f = database([
      begin,
      ownerUser,
      ownerDeviceLock,
      ownerSessionLock,
      rollback,
    ]);
    await expect(
      updateStaff(f.db, auth, ownerId, { status: "disabled" }),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    f.done();
  });
  test("owner revocation locks the target device first and records the target", async () => {
    const f = database([
      ...authority(),
      {
        query: new RegExp(
          `^select .* from \`devices\`.*'${staffDeviceId}'.*for update$`,
        ),
        row: staffDevice,
      },
      { query: /^update `devices`/, changed: 1 },
      { query: /^update `sessions`/, changed: 1 },
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (query) => expect(query).toContain("`permission_version` = 6"),
      },
      audit("device.revoke", "session", ownerId, staffDeviceId),
      commit,
    ]);
    expect(
      await revokeDevice(f.db, auth, staffId, staffDeviceId, true),
    ).toEqual({ ok: true, revokedCurrent: false });
    f.done();
  });
  test("staff self-service revocation stays session-bound without management audit", async () => {
    const f = database([
      begin,
      {
        query: new RegExp(
          `^select .* from \`users\`.*'${staffId}'.*for update$`,
        ),
        row: staff,
      },
      {
        query: new RegExp(
          `^select .* from \`devices\`.*'${staffDeviceId}'.*for update$`,
        ),
        row: staffDevice,
      },
      {
        query: /^select .* from `sessions`.*for update$/,
        row: staffSession,
      },
      { query: /^update `devices`/, changed: 1 },
      { query: /^update `sessions`/, changed: 1 },
      { query: /^update `users`/, changed: 1 },
      commit,
    ]);
    expect(await revokeDevice(f.db, staffAuth, staffId, staffDeviceId)).toEqual(
      { ok: true, revokedCurrent: true },
    );
    f.done();
  });
});

describe("canonical staff management actions", () => {
  test("normalizes identifiers and emits no undefined payload values", () => {
    const create = staffCreateAction({
      name: " Staff ",
      username: " Staff.Name ",
      phone: "09876543210",
      email: undefined,
      workRoleId: workRoleId.toUpperCase(),
    });
    expect(create).toEqual({
      kind: "staff.create",
      payload: {
        input: {
          name: "Staff",
          username: "staff.name",
          phone: "+919876543210",
          workRoleId,
        },
      },
    });
    expect(JSON.stringify(create)).not.toContain("undefined");

    expect(staffUpdateAction(staffId.toUpperCase(), { email: null })).toEqual({
      kind: "staff.update",
      payload: { staffId, input: { email: null } },
    });
    expect(staffResetAction(staffId)).toEqual({
      kind: "staff.reset",
      payload: { staffId },
    });
    expect(staffDeviceRevokeAction(staffId, staffDeviceId)).toEqual({
      kind: "device.revoke",
      payload: { staffId, deviceId: staffDeviceId },
    });
    expect(() => staffResetAction("not-a-uuid")).toThrow();
    expect(() => staffUpdateAction(staffId, {})).toThrow();
    expect(() => staffUpdateAction(staffId, { name: undefined })).toThrow();
  });
});

describe("Telegram staff management", () => {
  test("primary owner confirms staff creation without a session or TOTP", async () => {
    const input = {
      name: "  Telegram Staff  ",
      username: " Telegram.Staff ",
      phone: "09876543210",
      email: " Telegram@Example.COM ",
      workRoleId,
    };
    const action = staffCreateAction(input);
    expect(action.payload).toEqual({
      input: {
        name: "Telegram Staff",
        username: "telegram.staff",
        phone: "+919876543210",
        email: "telegram@example.com",
        workRoleId,
      },
    });
    const nonce = crypto.randomUUID();
    const f = database([
      begin,
      telegramOwnerSetting,
      telegramUsersLock,
      ...pendingAction(nonce, action),
      {
        query: /^select .* from `work_roles`.*for update$/,
        row: workRole,
      },
      {
        query: /^insert into `users`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain(`'${ownerId}'`);
          expect(query).toContain("'telegram.staff'");
        },
      },
      audit("staff.create", "telegram", "12345"),
      commit,
    ]);
    const actor: TelegramManagementActor = {
      ...telegramManagementActor(true),
      confirmationNonce: nonce,
    };
    const result = await createStaff(f.db, actor, input);
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/);
    f.done();
  });

  test("allowed Telegram administrator updates a staff account with its real actor in audit", async () => {
    const nonce = crypto.randomUUID();
    const action = staffUpdateAction(staffId, { status: "disabled" });
    const f = database([
      begin,
      telegramOwnerSetting,
      telegramUsersLock,
      aclLock(),
      aclLock(),
      ...pendingAction(nonce, action, "67890"),
      identityRead,
      { query: /^update `users`/, changed: 1 },
      { query: /^update `devices`/, changed: 1 },
      { query: /^update `sessions`/, changed: 1 },
      audit("staff.update", "telegram", "67890", staffId),
      commit,
    ]);
    const actor: TelegramManagementActor = {
      ...telegramManagementActor(true, 67890),
      confirmationNonce: nonce,
    };
    await updateStaff(f.db, actor, staffId, { status: "disabled" });
    f.done();
  });

  test("a disabled Telegram administrator grants no authority", async () => {
    const nonce = crypto.randomUUID();
    const action = staffUpdateAction(staffId, { status: "disabled" });
    const f = database([
      begin,
      telegramOwnerSetting,
      telegramUsersLock,
      aclLock(0),
      rollback,
    ]);
    const actor: TelegramManagementActor = {
      ...telegramManagementActor(true, 67890),
      confirmationNonce: nonce,
    };
    await expect(
      updateStaff(f.db, actor, staffId, { status: "disabled" }),
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(action.kind).toBe("staff.update");
    f.done();
  });

  test("Telegram management requires an exact pending confirmation nonce", async () => {
    const f = database([
      begin,
      telegramOwnerSetting,
      telegramUsersLock,
      rollback,
    ]);
    await expect(
      updateStaff(f.db, telegramManagementActor(false), staffId, {
        status: "disabled",
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);
    f.done();
  });

  test("Telegram cannot revoke an owner device even with a valid confirmation", async () => {
    const nonce = crypto.randomUUID();
    const action = staffDeviceRevokeAction(ownerId, ownerDeviceId);
    const f = database([
      begin,
      telegramOwnerSetting,
      ownerUser,
      ...pendingAction(nonce, action),
      rollback,
    ]);
    const actor: TelegramManagementActor = {
      ...telegramManagementActor(true),
      confirmationNonce: nonce,
    };
    await expect(
      revokeDevice(f.db, actor, ownerId, ownerDeviceId),
    ).rejects.toMatchObject({ code: "not_found", status: 404 });
    f.done();
  });

  test("Telegram revokes a staff device and audits the confirmed actor", async () => {
    const nonce = crypto.randomUUID();
    const action = staffDeviceRevokeAction(staffId, staffDeviceId);
    const f = database([
      begin,
      telegramOwnerSetting,
      telegramUsersLock,
      ...pendingAction(nonce, action),
      {
        query: new RegExp(
          `^select .* from \`devices\`.*'${staffDeviceId}'.*for update$`,
        ),
        row: staffDevice,
      },
      { query: /^update `devices`/, changed: 1 },
      { query: /^update `sessions`/, changed: 1 },
      { query: /^update `users`/, changed: 1 },
      audit("device.revoke", "telegram", "12345", staffDeviceId),
      commit,
    ]);
    const actor: TelegramManagementActor = {
      ...telegramManagementActor(true),
      confirmationNonce: nonce,
    };
    expect(await revokeDevice(f.db, actor, staffId, staffDeviceId)).toEqual({
      ok: true,
      revokedCurrent: false,
    });
    f.done();
  });
});
