import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import type { AuthContext, DeviceMeta } from "./session";
import {
  createStaff,
  updateStaff,
  revokeDevice,
  setPublicRegistration,
} from "./staff";
import { issueStaffCode } from "./staff-code";
import { sha256Hex } from "../lib/token";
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
  role: "packer",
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
const staffDevice: Row = {
  id: "a-staff-device",
  user_id: "staff-user",
  installation_id: meta.installationId ?? null,
  label: meta.label,
  platform: meta.platform,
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
const initial = (row = grant): Step => ({
  query: /^select .* from `qr_logins`.*limit/,
  row,
});
const ownerSetting: Step = {
  query: /^select .* from `app_settings`/,
  row: { value: auth.userId },
};
function actors(actor = owner, target = staff): Step[] {
  return [
    { query: /^select .* from `users`.*'owner-user'.*for update$/, row: actor },
    {
      query: /^select .* from `users`.*'staff-user'.*for update$/,
      row: target,
    },
  ];
}

function authority(
  actor = owner,
  target = staff,
  session = ownerSession,
): Step[] {
  return [
    begin,
    ...actors(actor, target),
    { query: /^select .* from `devices`.*for update$/, row: ownerDevice },
    { query: /^select .* from `sessions`.*for update$/, row: session },
    ownerSetting,
  ];
}
describe("staff security transactions", () => {
  test("role changes advance permissions without retiring devices", async () => {
    const f = database([
      ...authority(),
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (q) => expect(q).toContain("`permission_version` = 6"),
      },
      commit,
    ]);
    expect(
      await updateStaff(f.db, auth, "staff-user", { role: "admin" }),
    ).toEqual({ ok: true });
    f.done();
  });
  test("disabling retires devices and sessions in the same transaction", async () => {
    const f = database([
      ...authority(),
      { query: /^update `users`/, changed: 1 },
      { query: /^update `devices`/, changed: 1 },
      { query: /^update `sessions`/, changed: 1 },
      commit,
    ]);
    await updateStaff(f.db, auth, "staff-user", { status: "disabled" });
    f.done();
  });
  test("pending activation retires old tokens", async () => {
    const f = database([
      { query: /^select .* from `users`/, row: { id: "staff-user" } },
      ...authority(owner, { ...staff, status: "pending" }),
      { query: /^update `users`/, changed: 1 },
      { query: /^update `devices`/, changed: 1 },
      { query: /^update `sessions`/, changed: 1 },
      commit,
    ]);
    await createStaff(f.db, auth, {
      name: "Staff",
      phone: String(staff.phone),
      role: "packer",
    });
    f.done();
  });
  test("private creation does not consult public registration", async () => {
    const f = database([
      { query: /^select .* from `users`/ },
      begin,
      { query: /^select .* from `users`.*for update$/, row: owner },
      { query: /^select .* from `devices`.*for update$/, row: ownerDevice },
      { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
      ownerSetting,
      { query: /^insert into `users`/, changed: 1 },
      commit,
    ]);
    await createStaff(f.db, auth, {
      name: "Staff",
      phone: String(staff.phone),
      role: "packer",
    });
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
      updateStaff(f.db, auth, "staff-user", { role: "admin" }),
    ).rejects.toMatchObject({ code: "recent_totp_required" });
    f.done();
  });
  test("later admin cannot change security settings", async () => {
    const f = database([
      begin,
      {
        query: /^select .* from `users`.*for update$/,
        row: { ...owner, role: "admin" },
      },
      { query: /^select .* from `devices`.*for update$/, row: ownerDevice },
      { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
      rollback,
    ]);
    await expect(
      setPublicRegistration(f.db, { ...auth, role: "admin" }, true),
    ).rejects.toThrow();
    f.done();
  });
  test("owner account cannot be modified through staff", async () => {
    const f = database([]);
    await expect(
      updateStaff(f.db, auth, auth.userId, { status: "disabled" }),
    ).rejects.toThrow();
    f.done();
  });
  test("owner revocation locks sorted devices before session and increments target version", async () => {
    const f = database([
      begin,
      ...actors(),
      {
        query: /^select .* from `devices`.*'a-staff-device'.*for update$/,
        row: staffDevice,
      },
      {
        query: /^select .* from `devices`.*'z-owner-device'.*for update$/,
        row: ownerDevice,
      },
      { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
      ownerSetting,
      { query: /^update `devices`/, changed: 1 },
      { query: /^update `sessions`/, changed: 1 },
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (q) => expect(q).toContain("`permission_version` = 6"),
      },
      commit,
    ]);
    await revokeDevice(f.db, auth, "staff-user", "a-staff-device", true);
    f.done();
  });
  test.each([
    { status: "pending" },
    { claim_secret_hash: "wrong" },
    { installation_id: "wrong" },
  ])("unapproved or unbound staff code cannot issue: %j", async (change) => {
    const f = database([
      initial({
        ...grant,
        claim_secret_hash: await sha256Hex("x".repeat(43)),
        ...change,
      }),
    ]);
    expect(await issueStaffCode(f.db, code, "x".repeat(43), meta)).toBeNull();
    f.done();
  });
  test("approved staff code uses the stored mobile and binds a hashed code", async () => {
    const secret = "x".repeat(43);
    const row = { ...grant, claim_secret_hash: await sha256Hex(secret) };
    const f = database([
      initial(row),
      ...authority(),
      { query: /^select .* from `qr_logins`.*for update$/, row },
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (q) => expect(q).toContain("`otp_hash`"),
      },
      commit,
    ]);
    const result = await issueStaffCode(f.db, code, secret, meta);
    expect(result?.phone).toBe(String(staff.phone));
    expect(result?.otp).toMatch(/^\d{6}$/);
    f.done();
  });
  test.each([
    { expires_at: iso(-1) },
    { approved_device_id: "other" },
    { target_permission_version: 4 },
  ])("stale approval does not issue a code: %j", async (change) => {
    const secret = "x".repeat(43);
    const row = { ...grant, claim_secret_hash: await sha256Hex(secret) };
    const f = database([
      initial(row),
      ...authority(),
      {
        query: /^select .* from `qr_logins`.*for update$/,
        row: { ...row, ...change },
      },
      commit,
    ]);
    expect(await issueStaffCode(f.db, code, secret, meta)).toBeNull();
    f.done();
  });
});
