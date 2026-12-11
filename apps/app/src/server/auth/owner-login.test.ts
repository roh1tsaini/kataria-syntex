import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { AuthContext, DeviceMeta } from "./session";
import {
  issueOwnerEnrollment,
  startOwnerEnrollment,
  proveOwnerLogin,
  finishOwnerEnrollment,
  refreshOwnerProof,
} from "./owner-login";
import { sha256Hex } from "../lib/token";
import { loginOtpHash } from "./qr-login";
import { encryptTotpSecret, totpCode } from "./totp";
type Row = Record<string, string | number | null | undefined>;
type Step = {
  query: RegExp;
  row?: Row;
  changed?: number;
  fail?: boolean;
  inspect?: (query: string) => void;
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
      const step = steps[cursor++];
      if (!step) throw new Error("unexpected_fixture_statement");
      if (!step.query.test(body.query))
        throw new Error(
          `expected ${step.query}, got ${body.query}; queries ${queries.join(" | ")}`,
        );
      step.inspect?.(body.query);
      const fields =
        /^select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        step.fail
          ? { code: "1105", message: "fixture failure" }
          : {
              rows: step.row
                ? [
                    fields.map((name) =>
                      step.row?.[name] === null ||
                      step.row?.[name] === undefined
                        ? null
                        : String(step.row[name]),
                    ),
                  ]
                : [],
              types: fields.map((name) => ({
                name,
                type: typeof step.row?.[name] === "number" ? "INT" : "VARCHAR",
              })),
              rowsAffected: step.changed ?? 0,
            },
        {
          status: step.fail ? 400 : 200,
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
const auth: AuthContext = {
  userId: "owner-user",
  deviceId: "z-owner-device",
  sessionId: "owner-session",
  role: "super_admin",
  permissionVersion: 3,
};
const meta: DeviceMeta = {
  label: "Staff phone",
  platform: "android",
  installationId: "staff-installation-id",
};
const code = "ABCD-EFGH-JKMN-PQRS";
const hash = "c".repeat(64);
const owner: Row = {
  id: auth.userId,
  name: "Owner",
  phone: "+919987654321",
  email: null,
  role: "super_admin",
  status: "active",
  permission_version: 3,
  approved_by: auth.userId,
  approved_at: iso(-10000),
};
const staff: Row = {
  id: "staff-user",
  name: "Staff",
  phone: "+919876543210",
  email: null,
  role: "staff",
  status: "active",
  permission_version: 5,
  approved_by: auth.userId,
  approved_at: iso(-10000),
};
const ownerDevice: Row = {
  id: auth.deviceId,
  user_id: auth.userId,
  installation_id: "owner-installation-id",
  label: "Owner phone",
  platform: "android",
  user_agent: null,
  created_at: iso(-10000),
  last_seen_at: iso(),
  revoked_at: null,
};
const ownerSession: Row = {
  id: auth.sessionId,
  expires_at: iso(86_400_000),
  revoked_at: null,
  totp_verified_at: iso(-10000),
};
const grant: Row = {
  id: "qr-request",
  code,
  claim_secret_hash: hash,
  device_label: meta.label,
  device_platform: meta.platform,
  installation_id: meta.installationId ?? null,
  device_user_agent: null,
  purpose: "staff",
  claim_method: "qr",
  target_user_id: "staff-user",
  target_permission_version: 5,
  status: "approved",
  identifier: staff.phone,
  granted_to: "staff-user",
  approved_by: auth.userId,
  approved_at: iso(-1000),
  approved_device_id: auth.deviceId,
  approved_session_id: auth.sessionId,
  approver_permission_version: 3,
  approval_method: "session",
  totp_verified_at: null,
  otp_hash: null,
  otp_attempts: 0,
  otp_expires_at: null,
  otp_sent_at: null,
  claimed_at: null,
  expires_at: iso(600_000),
  created_at: iso(-2000),
};
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };

const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const secret = "JBSWY3DPEHPK3PXP";
const claim = "x".repeat(43);
const proof = {
  identifier: String(owner.phone),
  code: "123456",
  claimSecret: claim,
};
const setupMeta = { ...meta, installationId: "staff-installation-id" };
function setting(value = auth.userId): Step {
  return { query: /^select .* from `app_settings`/, row: { value } };
}
/** The owner setting resolves with the user lock, so the row carries it. */
function ownerLock(row = owner, ownerValue: string | null = auth.userId): Step {
  return {
    query: /^select .* from `users`.*for update$/,
    row: { ...row, value: ownerValue },
  };
}
function credential(row?: Row): Step {
  return { query: /^select .* from `owner_authenticators`.*for update$/, row };
}
async function setupGrant(change: Row = {}) {
  return {
    ...grant,
    purpose: "owner_setup",
    target_user_id: auth.userId,
    identifier: owner.phone,
    claim_secret_hash: "",
    otp_hash: await loginOtpHash("qr-request", auth.userId, proof.code),
    otp_expires_at: iso(300000),
    ...change,
  };
}
function context(row: Row): Step[] {
  return [
    begin,
    setting(),
    ownerLock(),
    { query: /^select .* from `devices`.*for update$/ },
    // The enrollment pointer is its own setting row, not the owner setting.
    setting("qr-request"),
    { query: /^select .* from `qr_logins`.*for update$/, row },
  ];
}
describe("owner login transaction integration", () => {
  test("an empty database creates a pending original account without granting Super Admin access", async () => {
    let auditSql = "";
    const f = database([
      begin,
      setting(""),
      { query: /^insert into `app_settings`/ },
      setting(""),
      { query: /^select .* from `users`.*for update$/ },
      { query: /^select .* from `users`.*limit/ },
      {
        query: /^insert into `users`/,
        changed: 1,
        inspect: (q) => {
          expect(q).toContain("'pending'");
          expect(q).toContain("'staff'");
          expect(q).not.toContain("password");
        },
      },
      { query: /^update `app_settings`/, changed: 1 },
      { query: /^insert into `qr_logins`/, changed: 1 },
      { query: /^insert into `app_settings`/, changed: 1 },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (q) => {
          auditSql = q;
          expect(q).toContain("'owner.enrollment.issue'");
          expect(q).toContain("'session'");
        },
      },
      commit,
    ]);
    const issued = await issueOwnerEnrollment(f.db, String(owner.phone), false);
    expect(issued.code).toMatch(/^\d{6}$/);
    expect(auditSql).not.toContain(issued.code);
    f.done();
  });
  test("recovery preserves the active authenticator and requires no old TOTP", async () => {
    let auditSql = "";
    const f = database([
      begin,
      setting(),
      ownerLock(),
      { query: /^insert into `app_settings`/ },
      setting(),
      {
        query: /^select .* from `owner_authenticators`/,
        row: { encrypted_secret: "active-ciphertext" },
      },
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (q) => {
          expect(q).toContain("owner_recovery");
          expect(q).not.toContain("active-ciphertext");
        },
      },
      { query: /^insert into `app_settings`/, changed: 1 },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (q) => {
          auditSql = q;
          expect(q).toContain("'owner.enrollment.issue'");
          expect(q).toContain("'session'");
        },
      },
      commit,
    ]);
    const issued = await issueOwnerEnrollment(f.db, undefined, true);
    expect(issued.recovery).toBe(true);
    expect(auditSql).not.toContain(issued.code);
    expect(
      f.queries.some((q) => q.startsWith("update `owner_authenticators`")),
    ).toBe(false);
    // Unified lock order: the users row locks before any app_settings row.
    const usersLock = f.queries.findIndex((q) =>
      /from `users`.*for update/.test(q),
    );
    const settingsLock = f.queries.findIndex((q) =>
      /from `app_settings`.*for update/.test(q),
    );
    expect(usersLock).toBeGreaterThanOrEqual(0);
    expect(usersLock).toBeLessThan(settingsLock);
    f.done();
  });
  test("private Telegram recovery records telegram actor audit without recording the code", async () => {
    const sentAt = Math.floor(Date.now() / 1000);
    let auditSql = "";
    const f = database([
      begin,
      setting(),
      ownerLock(),
      { query: /^insert into `app_settings`/ },
      setting(),
      setting(`${sentAt}:20`),
      {
        query: /^select .* from `owner_authenticators`/,
        row: { encrypted_secret: "active-ciphertext" },
      },
      { query: /^insert into `qr_logins`/, changed: 1 },
      { query: /^insert into `app_settings`/, changed: 1 },
      { query: /^insert into `app_settings`/, changed: 1 },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (q) => {
          auditSql = q;
          expect(q).toContain("'owner.enrollment.issue'");
          expect(q).toContain("'telegram'");
          expect(q).toContain("'12345'");
        },
      },
      commit,
    ]);
    const issued = await issueOwnerEnrollment(f.db, undefined, true, {
      updateId: 21,
      sentAt,
      actorId: "12345",
    });
    expect(issued?.code).toMatch(/^\d{6}$/);
    expect(auditSql).not.toContain(issued?.code ?? "");
    f.done();
  });
  test("a repeated Telegram command cannot replace a grant or issue another code", async () => {
    const sentAt = Math.floor(Date.now() / 1000);
    const f = database([
      begin,
      setting(),
      ownerLock(),
      { query: /^insert into `app_settings`/ },
      setting(),
      setting(`${sentAt}:21`),
      commit,
    ]);
    expect(
      await issueOwnerEnrollment(f.db, undefined, true, {
        updateId: 21,
        sentAt,
      }),
    ).toBeNull();
    f.done();
  });
  test.each(["telegram", "device", "lost grant"] as const)(
    "owner TOTP proof %s atomically binds the grant",
    async (method) => {
      const encrypted = await encryptTotpSecret(secret, auth.userId, key);
      const counter = Math.floor(Date.now() / 30_000);
      const row = {
        ...grant,
        purpose: "owner",
        status: "pending",
        identifier: owner.phone,
        installation_id: setupMeta.installationId,
        claim_secret_hash: await sha256Hex(claim),
      };
      const f = database([
        begin,
        setting(),
        ownerLock(),
        { query: /^select .* from `qr_logins`.*for update$/, row },
        ownerLock(),
        credential({
          user_id: auth.userId,
          encrypted_secret: encrypted,
          last_counter: -1,
        }),
        { query: /^update `owner_authenticators`/, changed: 1 },
        {
          query: /^update `qr_logins`/,
          changed: method === "lost grant" ? 0 : 1,
          inspect: (q) => {
            expect(q).toContain("totp_verified_at");
            if (method !== "device") {
              expect(q).toContain("owner_telegram");
              expect(q).toContain("target_permission_version");
              expect(q).toContain("approver_permission_version");
            }
          },
        },
        ...(method === "telegram"
          ? [
              {
                query: /^insert into `management_events`/,
                changed: 1,
                inspect: (q: string) => {
                  expect(q).toContain("'owner.otp.issue'");
                  expect(q).toContain("'session'");
                  expect(q).toContain(`'${String(grant.id)}'`);
                },
              },
            ]
          : []),
        method === "lost grant" ? rollback : commit,
      ]);
      const call = proveOwnerLogin(
        f.db,
        {
          code,
          claimSecret: claim,
          totp: await totpCode(secret, counter),
          method: method === "device" ? "device" : "telegram",
        },
        setupMeta,
        key,
      );
      if (method === "lost grant") await expect(call).rejects.toThrow();
      else {
        const result = await call;
        expect(result).not.toBeNull();
        if (method === "telegram") {
          expect(result?.otp).toMatch(/^\d{6}$/);
          const auditInsert = f.queries.find((q) =>
            /^insert into `management_events`/.test(q),
          );
          expect(auditInsert).toBeDefined();
          expect(auditInsert).not.toContain(result?.otp ?? "");
        } else expect(result?.otp).toBeUndefined();
      }
      f.done();
    },
  );
  test.each([false, true])(
    "refreshing recent owner proof rejects replay=%j",
    async (replay) => {
      const counter = Math.floor(Date.now() / 30_000);
      const f = database([
        begin,
        ownerLock(),
        { query: /^select .* from `devices`.*for update$/, row: ownerDevice },
        { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
        ownerLock(),
        credential({
          user_id: auth.userId,
          encrypted_secret: await encryptTotpSecret(secret, auth.userId, key),
          last_counter: replay ? counter : -1,
        }),
        ...(replay
          ? []
          : [
              { query: /^update `owner_authenticators`/, changed: 1 },
              { query: /^update `sessions`.*`totp_verified_at`/, changed: 1 },
            ]),
        commit,
      ]);
      expect(
        await refreshOwnerProof(
          f.db,
          auth,
          await totpCode(secret, counter),
          key,
        ),
      ).toBe(!replay);
      f.done();
    },
  );
  test("explicit phone selects existing original account, not earliest account", async () => {
    let auditSql = "";
    const f = database([
      begin,
      setting(""),
      { query: /^insert into `app_settings`/ },
      setting(""),
      {
        query: /^select .* from `users`.*`phone`.*for update$/,
        row: owner,
        inspect: (q) => expect(q).toContain(String(owner.phone)),
      },
      { query: /^update `app_settings`/, changed: 1 },
      { query: /^insert into `qr_logins`/, changed: 1 },
      { query: /^insert into `app_settings`/, changed: 1 },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (q) => {
          auditSql = q;
          expect(q).toContain("'owner.enrollment.issue'");
        },
      },
      commit,
    ]);
    const issued = await issueOwnerEnrollment(f.db, String(owner.phone), false);
    expect(issued.code).toMatch(/^\d{6}$/);
    expect(auditSql).not.toContain(issued.code);
    f.done();
  });
  test("cannot create a new owner when any account exists", async () => {
    const f = database([
      begin,
      setting(""),
      { query: /^insert into `app_settings`/ },
      setting(""),
      { query: /^select .* from `users`.*for update$/ },
      { query: /^select .* from `users`/, row: { id: "existing" } },
      rollback,
    ]);
    await expect(
      issueOwnerEnrollment(f.db, String(owner.phone), false),
    ).rejects.toThrow();
    f.done();
  });
  test("configured owner cannot be reassigned by another phone", async () => {
    const f = database([
      begin,
      setting(),
      ownerLock(),
      { query: /^insert into `app_settings`/ },
      setting(),
      rollback,
    ]);
    await expect(
      issueOwnerEnrollment(f.db, "+919999999999", false),
    ).rejects.toThrow();
    f.done();
  });
  test.each([
    { otp_expires_at: iso(-1) },
    { claimed_at: iso() },
    {
      claim_secret_hash: "incorrect",
      installation_id: setupMeta.installationId,
    },
  ])("invalid setup grant changes no credentials: %j", async (change) => {
    const f = database([...context(await setupGrant(change)), commit]);
    expect(await startOwnerEnrollment(f.db, proof, setupMeta, key)).toBeNull();
    f.done();
  });
  test("wrong Telegram proof only increments attempt count", async () => {
    const f = database([
      ...context(await setupGrant()),
      { query: /^update `qr_logins` set `otp_attempts`/, changed: 1 },
      commit,
    ]);
    expect(
      await startOwnerEnrollment(
        f.db,
        { ...proof, code: "654321" },
        setupMeta,
        key,
      ),
    ).toBeNull();
    f.done();
  });
  test("setup binds secret and installation after staging encrypted credential", async () => {
    const f = database([
      ...context(await setupGrant()),
      ownerLock(),
      credential(),
      { query: /^insert into `owner_authenticators`/, changed: 1 },
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (q) => {
          expect(q).toContain(String(setupMeta.installationId));
          expect(q).not.toContain(claim);
        },
      },
      commit,
    ]);
    expect(
      (await startOwnerEnrollment(f.db, proof, setupMeta, key))?.secret,
    ).toBeTruthy();
    f.done();
  });
  test("lost TOTP counter CAS cannot approve Telegram login", async () => {
    const encrypted = await encryptTotpSecret(secret, auth.userId, key);
    const token = await totpCode(secret, Math.floor(Date.now() / 30000));
    const row = {
      ...grant,
      purpose: "owner",
      status: "pending",
      identifier: owner.phone,
      installation_id: setupMeta.installationId,
      claim_secret_hash: await sha256Hex(claim),
    };
    const f = database([
      begin,
      setting(),
      ownerLock(),
      { query: /^select .* from `qr_logins`/, row },
      ownerLock(),
      credential({
        user_id: auth.userId,
        encrypted_secret: encrypted,
        last_counter: -1,
        pending_secret: null,
        pending_request_id: null,
        pending_expires_at: null,
        updated_at: iso(),
      }),
      { query: /^update `owner_authenticators`/, changed: 0 },
      commit,
    ]);
    expect(
      await proveOwnerLogin(
        f.db,
        { code, claimSecret: claim, totp: token, method: "telegram" },
        setupMeta,
        key,
      ),
    ).toBeNull();
    f.done();
  });
  test.each(["success", "lost grant", "session failure"])(
    "confirmation %s keeps all writes in one transaction",
    async (outcome) => {
      const encrypted = await encryptTotpSecret(secret, auth.userId, key);
      const token = await totpCode(secret, Math.floor(Date.now() / 30000));
      const row = await setupGrant({
        claim_secret_hash: await sha256Hex(claim),
        installation_id: setupMeta.installationId,
      });
      const steps: Step[] = [
        ...context(row),
        ownerLock(),
        credential({
          user_id: auth.userId,
          encrypted_secret: null,
          last_counter: -1,
          pending_secret: encrypted,
          pending_request_id: "qr-request",
          pending_expires_at: iso(300000),
          updated_at: iso(),
        }),
        { query: /^update `owner_authenticators`/, changed: 1 },
        {
          query: /^update `qr_logins` set .*`claimed_at`/,
          changed: outcome === "lost grant" ? 0 : 1,
        },
      ];
      if (outcome !== "lost grant")
        steps.push(
          { query: /^update `users`/, changed: 1 },
          { query: /^update `sessions`/, changed: 1 },
          {
            query: /^select `role`, `status` from `users`/,
            row: { role: "super_admin", status: "active" },
          },
          { query: /^insert into `devices`/, changed: 1 },
          {
            query: /^insert into `sessions`/,
            changed: 1,
            fail: outcome === "session failure",
          },
        );
      steps.push(outcome === "success" ? commit : rollback);
      const f = database(steps);
      const call = finishOwnerEnrollment(
        f.db,
        { ...proof, totp: token, requestId: "qr-request" },
        setupMeta,
        key,
      );
      if (outcome === "success") expect((await call)?.userId).toBe(auth.userId);
      else await expect(call).rejects.toThrow();
      f.done();
    },
  );
});
