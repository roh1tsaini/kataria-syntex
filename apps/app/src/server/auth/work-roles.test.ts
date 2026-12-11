import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { WORK_ROLE_PERMISSION_CATALOG } from "@kataria-syntex/shared/work-role-core";
import { AuthorizationError } from "./errors";
import {
  createTelegramActor,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";
import type { AuthContext } from "./session";
import {
  createWorkRole,
  listWorkRoles,
  updateWorkRole,
  workRoleCreateAction,
  workRoleUpdateAction,
} from "./work-roles";

type Row = Record<string, string | number | null | undefined>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  changed?: number;
  error?: { code: string; message: string };
  inspect?: (query: string, body: unknown) => void;
};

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
      const step = steps[cursor];
      if (
        /^ROLLBACK$/i.test(body.query) &&
        step &&
        !step.query.test(body.query)
      ) {
        return Response.json(
          { rows: [], types: [], rowsAffected: 0 },
          { headers: { "TiDB-Session": "work-role-test-session" } },
        );
      }
      cursor += 1;
      if (!step) throw new Error(`Unexpected query: ${body.query}`);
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
        step.error
          ? step.error
          : {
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
        {
          status: step.error ? 400 : 200,
          headers: { "TiDB-Session": "work-role-test-session" },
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

const ownerId = "00000000-0000-4000-8000-000000000001";
const telegramEnv: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_GROUP_ID: "-1001234567890",
  TELEGRAM_WEBHOOK_SECRET: "work-role-test-secret".padEnd(32, "x"),
};
const auth: AuthContext = {
  userId: ownerId,
  deviceId: "00000000-0000-4000-8000-000000000002",
  sessionId: "00000000-0000-4000-8000-000000000003",
  role: "super_admin",
  permissionVersion: 3,
};
const at = (delta = 0) => new Date(Date.now() + delta).toISOString();
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };

function telegramActor(nonce: string, updateId = 123_456) {
  const now = Date.now();
  const telegram = createTelegramActor(
    telegramEnv,
    telegramEnv.TELEGRAM_WEBHOOK_SECRET,
    {
      updateId,
      actorId: 67890,
      chatId: -1001234567890,
      chatType: "supergroup",
      messageTimestamp: Math.floor(now / 1000),
    },
    now,
  );
  if (!telegram) throw new Error("telegram_actor_factory_failed");
  return {
    source: "telegram" as const,
    env: telegramEnv,
    telegram,
    confirmationNonce: nonce,
  };
}

function telegramAuthority(
  actionKind: string,
  payloadJson: string,
  status = "pending",
): Step[] {
  return [
    {
      query: /^select .* from `app_settings`.*limit 1$/,
      row: { value: ownerId },
    },
    {
      query: /^select .* from `users`.*for update$/,
      row: {
        id: ownerId,
        name: "Owner",
        phone: "+919876543210",
        email: null,
        role: "super_admin",
        status: "active",
        permission_version: 3,
        approved_by: ownerId,
        approved_at: at(-60_000),
        value: ownerId,
      },
    },
    {
      query: /^select .* from `telegram_admins`.*for update$/,
      row: { telegram_id: "67890", enabled: 1 },
    },
    {
      query: /^select .* from `telegram_admins`.*for update$/,
      row: { telegram_id: "67890", enabled: 1 },
    },
    {
      query: /^select .* from `telegram_pending_actions`.*limit 1$/,
      row: {
        nonce: "00000000-0000-4000-8000-000000000099",
        source_update_id: "123456",
        actor_id: "67890",
        group_id: "-1001234567890",
        action_kind: actionKind,
        payload_json: payloadJson,
        status,
        created_at: at(-60_000),
        expires_at: at(60_000),
        consumed_at: null,
        cancelled_at: null,
      },
    },
  ];
}

function auditInsert(
  actorSource: string,
  actorId: string,
  action: string,
  subjectId?: string | (() => string),
): Step {
  return {
    query: /^insert into `management_events`/,
    inspect: (query) => {
      for (const expected of [actorSource, actorId, ownerId, action])
        expect(query).toContain(expected);
      const subject = typeof subjectId === "function" ? subjectId() : subjectId;
      if (subject) expect(query).toContain(subject);
    },
  };
}

function ownerAuthority(proofAt = at()): Step[] {
  return [
    {
      query: /^select .* from `users`.*for update$/,
      row: {
        id: ownerId,
        name: "Owner",
        phone: "+919876543210",
        email: null,
        role: "super_admin",
        status: "active",
        permission_version: 3,
        approved_by: ownerId,
        approved_at: at(-60_000),
        // The owner setting resolves with the user lock.
        value: ownerId,
      },
    },
    {
      query: /^select .* from `devices`.*for update$/,
      row: { id: auth.deviceId, revoked_at: null, last_seen_at: at() },
    },
    {
      query: /^select .* from `sessions`.*for update$/,
      row: {
        id: auth.sessionId,
        expires_at: at(60_000),
        revoked_at: null,
        totp_verified_at: proofAt,
      },
    },
  ];
}

const baseRole: Row = {
  id: "00000000-0000-4000-8000-000000000004",
  name: "Stock",
  name_key: "stock",
  permissions: '["stock.view"]',
  all_work_permissions: 0,
  version: 4,
  created_at: at(-120_000),
  updated_at: at(-60_000),
  created_by: ownerId,
  updated_by: ownerId,
};

describe("owner work-role storage", () => {
  test("lists through a locked owner transaction", async () => {
    const f = database([
      begin,
      ...ownerAuthority(),
      {
        query: /^select .* from `work_roles`.*order by/,
        row: baseRole,
      },
      commit,
    ]);
    const roles = await listWorkRoles(f.db, auth);
    expect(roles).toHaveLength(1);
    expect(roles[0]).toMatchObject({
      id: baseRole.id,
      name: "Stock",
      permissions: ["stock.view"],
      version: 4,
      createdBy: ownerId,
      updatedBy: ownerId,
    });
    f.done();
  });

  test("rejects non-owner authority before listing roles", async () => {
    const staffAuth = { ...auth, role: "staff" as const };
    const f = database([
      begin,
      {
        query: /^select .* from `users`.*for update$/,
        row: { ...ownerAuthority()[0]?.row, role: "staff" },
      },
      {
        query: /^select .* from `devices`.*for update$/,
        row: { id: auth.deviceId, revoked_at: null, last_seen_at: at() },
      },
      {
        query: /^select .* from `sessions`.*for update$/,
        row: {
          id: auth.sessionId,
          expires_at: at(60_000),
          revoked_at: null,
          totp_verified_at: at(),
        },
      },
      rollback,
    ]);
    await expect(listWorkRoles(f.db, staffAuth)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    f.done();
  });

  test("creates with fresh proof and writes every permission for all-work roles", async () => {
    let createdRoleId = "";
    const f = database([
      begin,
      ...ownerAuthority(),
      {
        query: /^insert into `work_roles`/,
        inspect: (query) => {
          createdRoleId = /values \('([^']+)'/i.exec(query)?.[1] ?? "";
        },
      },
      auditInsert("session", ownerId, "role.create", () => createdRoleId),
      commit,
    ]);
    const role = await createWorkRole(f.db, auth, {
      name: "All work",
      permissions: [],
      allWorkPermissions: true,
    });
    expect(role).toMatchObject({
      name: "All work",
      permissions: WORK_ROLE_PERMISSION_CATALOG,
      allWorkPermissions: true,
      version: 1,
      createdBy: ownerId,
      updatedBy: ownerId,
    });
    f.done();
  });

  test("requires fresh owner proof before creating", async () => {
    const f = database([begin, ...ownerAuthority(at(-6 * 60_000)), rollback]);
    await expect(
      createWorkRole(f.db, auth, {
        name: "No access",
        permissions: [],
        allWorkPermissions: false,
      }),
    ).rejects.toMatchObject({ code: "recent_totp_required" });
    f.done();
  });

  test("converts the case-insensitive unique-index collision to a conflict", async () => {
    const f = database([
      begin,
      ...ownerAuthority(),
      {
        query: /^insert into `work_roles`/,
        error: { code: "1062", message: "Duplicate role name" },
      },
      rollback,
    ]);
    await expect(
      createWorkRole(f.db, auth, {
        name: "sToCk",
        permissions: [],
        allWorkPermissions: false,
      }),
    ).rejects.toMatchObject({ code: "operation_conflict", status: 409 });
    f.done();
  });

  test("updates with an expected version, retaining creation attribution", async () => {
    const f = database([
      begin,
      ...ownerAuthority(),
      {
        query: /^select .* from `work_roles`.*for update$/,
        row: baseRole,
      },
      {
        query: /^update `work_roles`/,
        changed: 1,
        inspect: (query) => expect(query).toMatch(/where .*`version` = 4/),
      },
      auditInsert("session", ownerId, "role.update", String(baseRole.id)),
      commit,
    ]);
    const role = await updateWorkRole(f.db, auth, String(baseRole.id), {
      name: "Stock and receipts",
      permissions: ["stock.view", "receipts.manage"],
      allWorkPermissions: false,
      version: 4,
    });
    expect(role).toMatchObject({
      name: "Stock and receipts",
      permissions: ["stock.view", "receipts.manage"],
      version: 5,
      createdBy: ownerId,
      updatedBy: ownerId,
    });
    f.done();
  });

  test("canonicalizes Telegram role proposals and records the opaque actor without TOTP", async () => {
    const nonce = "00000000-0000-4000-8000-000000000099";
    const input = {
      name: "  Bot role  ",
      permissions: ["receipts.manage", "stock.view", "stock.view"],
      allWorkPermissions: false,
    };
    const action = workRoleCreateAction(input);
    expect(action).toEqual({
      kind: "role.create",
      payload: {
        name: "Bot role",
        permissions: ["stock.view", "receipts.manage"],
        allWorkPermissions: false,
      },
    });
    let createdRoleId = "";
    const f = database([
      begin,
      ...telegramAuthority(
        "role.create",
        '{"allWorkPermissions":false,"name":"Bot role","permissions":["stock.view","receipts.manage"]}',
      ),
      { query: /^update `telegram_pending_actions`/, changed: 1 },
      {
        query: /^insert into `work_roles`/,
        inspect: (query) => {
          createdRoleId = /values \('([^']+)'/i.exec(query)?.[1] ?? "";
          expect(query).toContain("telegram:67890");
        },
      },
      auditInsert("telegram", "67890", "role.create", () => createdRoleId),
      commit,
    ]);
    const role = await createWorkRole(f.db, telegramActor(nonce), input);
    expect(role).toMatchObject({
      name: "Bot role",
      createdBy: "telegram:67890",
      updatedBy: "telegram:67890",
    });
    const auditIndex = f.queries.findIndex((query) =>
      /^insert into `management_events`/i.test(query),
    );
    const commitIndex = f.queries.findIndex((query) => /^COMMIT$/i.test(query));
    expect(auditIndex).toBeGreaterThanOrEqual(0);
    expect(auditIndex).toBeLessThan(commitIndex);
    f.done();
  });

  test("confirms Telegram role updates against role ID, version and normalized fields", async () => {
    const nonce = "00000000-0000-4000-8000-000000000099";
    const input = {
      name: "Yarn role",
      permissions: ["receipts.manage", "stock.view"],
      allWorkPermissions: false,
      version: 4,
    };
    const action = workRoleUpdateAction(String(baseRole.id), input);
    expect(action).toEqual({
      kind: "role.update",
      payload: {
        roleId: String(baseRole.id),
        version: 4,
        name: "Yarn role",
        permissions: ["stock.view", "receipts.manage"],
        allWorkPermissions: false,
      },
    });
    const f = database([
      begin,
      ...telegramAuthority(
        "role.update",
        `{"allWorkPermissions":false,"name":"Yarn role","permissions":["stock.view","receipts.manage"],"roleId":"${baseRole.id}","version":4}`,
      ),
      { query: /^update `telegram_pending_actions`/, changed: 1 },
      {
        query: /^select .* from `work_roles`.*for update$/,
        row: baseRole,
      },
      {
        query: /^update `work_roles`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toMatch(/where .*`version` = 4/);
          expect(query).toContain("telegram:67890");
        },
      },
      auditInsert("telegram", "67890", "role.update", String(baseRole.id)),
      commit,
    ]);
    const role = await updateWorkRole(
      f.db,
      telegramActor(nonce),
      String(baseRole.id),
      input,
    );
    expect(role).toMatchObject({
      version: 5,
      createdBy: ownerId,
      updatedBy: "telegram:67890",
    });
    const auditIndex = f.queries.findIndex((query) =>
      /^insert into `management_events`/i.test(query),
    );
    const commitIndex = f.queries.findIndex((query) => /^COMMIT$/i.test(query));
    expect(auditIndex).toBeGreaterThanOrEqual(0);
    expect(auditIndex).toBeLessThan(commitIndex);
    f.done();
  });

  test.each([
    [
      "replayed confirmation",
      '{"allWorkPermissions":false,"name":"Bot role","permissions":["stock.view"]}',
      "consumed",
    ],
    [
      "changed payload",
      '{"allWorkPermissions":false,"name":"Different role","permissions":["stock.view"]}',
      "pending",
    ],
  ])(
    "rejects a Telegram %s before writing a role",
    async (_label, payload, status) => {
      const input = {
        name: "Bot role",
        permissions: ["stock.view"],
        allWorkPermissions: false,
      };
      const f = database([
        begin,
        ...telegramAuthority("role.create", payload, status),
        rollback,
      ]);
      await expect(
        createWorkRole(
          f.db,
          telegramActor("00000000-0000-4000-8000-000000000099"),
          input,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
      f.done();
    },
  );

  test("rejects stale versions without issuing an update", async () => {
    const f = database([
      begin,
      ...ownerAuthority(),
      {
        query: /^select .* from `work_roles`.*for update$/,
        row: { ...baseRole, version: 5 },
      },
      rollback,
    ]);
    await expect(
      updateWorkRole(f.db, auth, String(baseRole.id), {
        name: "Stale edit",
        permissions: ["stock.view"],
        allWorkPermissions: false,
        version: 4,
      }),
    ).rejects.toMatchObject({ code: "operation_conflict", status: 409 });
    f.done();
  });
});
