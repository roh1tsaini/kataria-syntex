import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  approveQrLogin,
  claimQrLogin,
  createQrLogin,
  loginOtpHash,
  normalizeQrCode,
  qrLoginInfo,
} from "./qr-login";
import type { AuthContext, DeviceMeta } from "./session";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  /** A statement that locks several rows at once, such as the user lock. */
  rows?: Row[];
  changed?: number;
  fail?: boolean;
  inspect?: (query: string) => void;
};
/** A lock statement answers exactly the ids it names. */
function fixtureRows(step: Step, query: string): Row[] {
  const rows = step.rows ?? (step.row ? [step.row] : []);
  const named = /\`[a-z_]+\`\.\`id\` in \(([^)]*)\)/.exec(query)?.[1];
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
      return Response.json(
        step.fail
          ? { code: "1105", message: "fixture failure" }
          : {
              rows: fixture.map((row) =>
                fields.map((name) =>
                  row[name] === null || row[name] === undefined
                    ? null
                    : String(row[name]),
                ),
              ),
              types: fields.map((name) => ({
                name,
                type:
                  typeof fixture[0]?.[name] === "number" ? "INT" : "VARCHAR",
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
  label: "Owner phone",
  platform: "android",
  installationId: "owner-waiting-installation",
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
const waitingDevice: Row = {
  id: "a-owner-device",
  user_id: auth.userId,
  installation_id: meta.installationId ?? null,
  label: meta.label,
  platform: meta.platform,
  user_agent: null,
  created_at: iso(-10000),
  last_seen_at: iso(),
  revoked_at: null,
};
const approvingDevice: Row = {
  id: auth.deviceId,
  user_id: auth.userId,
  installation_id: "owner-approving-installation",
  label: "Owner laptop",
  platform: "web",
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
  requested_name: null,
  device_platform: meta.platform,
  installation_id: meta.installationId ?? null,
  device_user_agent: null,
  purpose: "owner",
  claim_method: "qr",
  target_user_id: auth.userId,
  target_permission_version: 3,
  status: "approved",
  identifier: owner.phone,
  granted_to: auth.userId,
  approved_by: auth.userId,
  approved_at: iso(-1000),
  approved_device_id: auth.deviceId,
  approved_session_id: auth.sessionId,
  approver_permission_version: 3,
  approval_method: "session",
  totp_verified_at: iso(-10000),
  otp_hash: null,
  otp_attempts: 0,
  otp_expires_at: null,
  otp_sent_at: null,
  claimed_at: null,
  expires_at: iso(600_000),
  created_at: iso(-2000),
};
const pendingGrant: Row = {
  ...grant,
  status: "pending",
  approved_at: null,
  approved_device_id: null,
  approved_session_id: null,
  granted_to: null,
  approved_by: null,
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
const ownerUser = (row = owner): Step => ({
  query: /^select .* from `users`.*'owner-user'.*for update$/,
  row,
});
const staffRow: Row = {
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
/** One statement locks the approver and the target together, in id order. */
const usersLock = (rows: Row[]): Step => ({
  query: /^select .* from `users`.*for update$/,
  rows,
});
const approvingDeviceLock: Step = {
  query: /^select .* from `devices`.*'z-owner-device'.*for update$/,
  row: approvingDevice,
};
/** Every requested device locks in one ascending statement, never one each. */
const devicesLock = (rows: Row[]): Step => ({
  query:
    /^select .* from `devices` where `devices`\.`id` in \([^)]*\) order by `devices`\.`id` asc for update$/,
  rows,
});
function claimReads(
  options: {
    locked?: Row;
    initialRow?: Row;
    device?: Row;
    session?: Row;
    existing?: boolean;
    actor?: Row;
  } = {},
): Step[] {
  const waiting = options.device ?? waitingDevice;
  return [
    initial(options.initialRow),
    begin,
    ownerUser(options.actor),
    ownerSetting,
    {
      query: /^select `id` from `devices`.*`installation_id`.*limit/,
      row: options.existing === false ? undefined : { id: waiting.id },
    },
    devicesLock(
      options.existing === false
        ? [approvingDevice]
        : [waiting, approvingDevice],
    ),
    {
      query: /^select .* from `sessions`.*for update$/,
      row: options.session ?? ownerSession,
    },
    {
      query: /^select .* from `qr_logins`.*for update$/,
      row: options.locked ?? grant,
    },
  ];
}
function telegramClaimReads(locked: Row): Step[] {
  return [
    initial(locked),
    begin,
    ownerUser(),
    ownerSetting,
    {
      query: /^select `id` from `devices`.*`installation_id`.*limit/,
      row: { id: waitingDevice.id },
    },
    devicesLock([waitingDevice, approvingDevice]),
    { query: /^select .* from `qr_logins`.*for update$/, row: locked },
  ];
}
function approveReads(row: Row = pendingGrant): Step[] {
  return [
    begin,
    ownerUser(),
    approvingDeviceLock,
    { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
    ownerSetting,
    { query: /^select .* from `qr_logins`.*for update$/, row },
  ];
}
const claimUpdate: Step = {
  query: /^update `qr_logins` set `claimed_at`/,
  changed: 1,
};
const sessionUser: Step = {
  query: /^select `role`, `status` from `users`/,
  row: { role: "super_admin", status: "active" },
};

describe("owner-only QR approval and transactional device claims", () => {
  test("normalized codes accept separators and reject injected punctuation without SQL", async () => {
    expect(normalizeQrCode("abcd efgh jkmn pqrs")).toBe(code);
    expect(normalizeQrCode("ABCD<script>EFGH-JKMN-PQRS")).toBe("");
    const f = database([]);
    expect(await claimQrLogin(f.db, "bad", hash, meta)).toEqual({
      status: "not_found",
    });
    f.done();
  });
  test("a new QR request is always an owner proof request", async () => {
    const f = database([
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("'owner'");
          expect(query).not.toContain("'staff'");
        },
      },
    ]);
    const result = await createQrLogin(
      f.db,
      { type: "phone", value: String(owner.phone) },
      hash,
      meta,
    );
    expect(normalizeQrCode(result.code)).toBe(result.code);
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
    f.done();
  });
  test("wrong waiting-device proof cannot burn a grant or create a transaction", async () => {
    const f = database([initial()]);
    expect(await claimQrLogin(f.db, code, "d".repeat(64), meta)).toEqual({
      status: "pending",
      reason: "invalid_proof",
    });
    f.done();
  });
  test("changed installation is rejected before authority work", async () => {
    const f = database([initial()]);
    expect(
      await claimQrLogin(f.db, code, hash, {
        ...meta,
        installationId: "other-installation-id",
      }),
    ).toEqual({ status: "pending", reason: "invalid_proof" });
    f.done();
  });
  test("the owner identity owns the new session; both devices lock before session authority", async () => {
    const f = database([
      ...claimReads(),
      claimUpdate,
      sessionUser,
      {
        query: /^insert into `sessions`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("'a-owner-device'");
          expect(query).not.toContain("'z-owner-device'");
        },
      },
      commit,
    ]);
    const result = await claimQrLogin(f.db, code, hash, meta);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("missing_session");
    expect(result.userId).toBe(auth.userId);
    expect(result.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(f.queries.join("\n")).not.toContain(result.session.token);
    const deviceReads = f.queries.filter(
      (query) => query.startsWith("select") && query.includes("`devices`"),
    );
    // The waiting device and the approving device lock together in one
    // ascending statement before the session authority read.
    expect(deviceReads).toHaveLength(2);
    const deviceLock = deviceReads.find((query) =>
      query.includes("for update"),
    );
    expect(deviceLock).toContain("'a-owner-device'");
    expect(deviceLock).toContain("'z-owner-device'");
    f.done();
  });
  test("a missing waiting device is created from immutable request metadata after successful claim", async () => {
    const f = database([
      ...claimReads({ existing: false }),
      claimUpdate,
      sessionUser,
      {
        query: /^insert into `devices`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("'owner-user'");
          expect(query).toContain("'Owner phone'");
          expect(query).not.toContain("Spoofed");
        },
      },
      { query: /^insert into `sessions`/, changed: 1 },
      commit,
    ]);
    expect(
      (
        await claimQrLogin(f.db, code, hash, {
          ...meta,
          label: "Spoofed",
          platform: "web",
        })
      ).status,
    ).toBe("ok");
    f.done();
  });
  test("lost single-use CAS does not allocate a session", async () => {
    const f = database([
      ...claimReads(),
      { query: /^update `qr_logins` set `claimed_at`/, changed: 0 },
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "not_found",
    });
    f.done();
  });
  test("session write failure rolls back the consumed claim", async () => {
    const f = database([
      ...claimReads(),
      claimUpdate,
      sessionUser,
      { query: /^insert into `sessions`/, fail: true },
      rollback,
    ]);
    await expect(claimQrLogin(f.db, code, hash, meta)).rejects.toThrow();
    f.done();
  });
  test.each([
    {
      name: "owner permission changed",
      actor: { ...owner, permission_version: 4 },
      setting: ownerSetting,
    },
    {
      name: "owner disabled",
      actor: { ...owner, status: "disabled" },
      setting: ownerSetting,
    },
    {
      name: "owner role reduced",
      actor: { ...owner, role: "staff" },
      setting: ownerSetting,
    },
    {
      name: "configured owner changed",
      actor: owner,
      setting: {
        query: /^select .* from `app_settings`/,
        row: { value: "another-owner" },
      } satisfies Step,
    },
  ])("unused owner approval fails after $name", async ({ actor, setting }) => {
    const f = database([initial(), begin, ownerUser(actor), setting, commit]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
  test("a retired staff target cannot claim an owner-purpose row", async () => {
    const f = database([
      initial({
        ...grant,
        target_user_id: "staff-user",
        granted_to: "staff-user",
        identifier: "+919876543210",
      }),
      begin,
      usersLock([owner, staffRow]),
      ownerSetting,
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
  test.each(["staff", "owner_setup", "owner_recovery"])(
    "a %s row is never claimable as owner QR login",
    async (purpose) => {
      const f = database([initial({ ...grant, purpose })]);
      expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
        status: "not_found",
      });
      f.done();
    },
  );
  test("revoked approving session fails before claim mutation", async () => {
    const steps = claimReads({
      session: { ...ownerSession, revoked_at: iso() },
    });
    steps.pop();
    const f = database([...steps, rollback]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
  test("revoking the waiting device after approval prevents its reuse", async () => {
    const f = database([
      ...claimReads({ device: { ...waitingDevice, revoked_at: iso() } }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
  test("expiry is rechecked under the request lock", async () => {
    const f = database([
      ...claimReads({ locked: { ...grant, expires_at: iso(-1) } }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "expired",
    });
    f.done();
  });
  test("stale owner proof cannot claim a session", async () => {
    const f = database([
      ...claimReads({
        locked: { ...grant, totp_verified_at: iso(-5 * 60_000 - 1) },
      }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
  test("metadata change between lookup and locked read cannot switch the reserved device", async () => {
    const f = database([
      ...claimReads({
        locked: { ...grant, installation_id: "other-installation-id" },
      }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
  test("owner session approval stores the owner identity without a staff target", async () => {
    const f = database([
      ...approveReads(),
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("`target_permission_version` = 3");
          expect(query).toContain("`granted_to` = 'owner-user'");
          expect(query).toContain("`target_user_id` = 'owner-user'");
          expect(query).not.toContain("staff-user");
        },
      },
      commit,
    ]);
    expect(
      await approveQrLogin(
        f.db,
        { id: "qr-request", suffix: "pqrs" },
        auth,
        auth.userId,
      ),
    ).toMatchObject({ kind: "ok", grantedTo: auth.userId });
    f.done();
  });
  test("owner session OTP approval records an audit event without recording the code", async () => {
    let auditSql = "";
    const f = database([
      ...approveReads(),
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("`claim_method` = 'otp'");
          expect(query).toContain("`otp_hash`");
        },
      },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (query) => {
          auditSql = query;
          expect(query).toContain("'owner.otp.issue'");
          expect(query).toContain("'session'");
          expect(query).toContain(`'${auth.userId}'`);
          expect(query).toContain("'qr-request'");
        },
      },
      commit,
    ]);
    const approved = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      auth,
      auth.userId,
      { claimMethod: "otp" },
    );
    expect(approved).toMatchObject({ kind: "ok", grantedTo: auth.userId });
    if (approved.kind !== "ok" || !approved.otp)
      throw new Error("expected otp");
    expect(approved.otp).toMatch(/^\d{6}$/);
    expect(auditSql).not.toContain(approved.otp);
    f.done();
  });
  test.each(["staff", "owner_setup", "owner_recovery"])(
    "owner approval denies a %s row",
    async (purpose) => {
      const f = database([
        ...approveReads({ ...pendingGrant, purpose }),
        commit,
      ]);
      expect(
        await approveQrLogin(
          f.db,
          { id: "qr-request", suffix: "pqrs" },
          auth,
          auth.userId,
        ),
      ).toEqual({ kind: "not_found" });
      f.done();
    },
  );
  test("a staff target cannot be approved even by the owner", async () => {
    const f = database([
      begin,
      usersLock([owner, staffRow]),
      approvingDeviceLock,
      { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
      ownerSetting,
      { query: /^select .* from `qr_logins`.*for update$/, row: pendingGrant },
      commit,
    ]);
    expect(
      await approveQrLogin(
        f.db,
        { id: "qr-request", suffix: "PQRS" },
        auth,
        "staff-user",
      ),
    ).toEqual({ kind: "unknown_target" });
    f.done();
  });
  test("a non-owner session cannot approve a QR request", async () => {
    const f = database([
      begin,
      ownerUser({ ...owner, role: "staff" }),
      approvingDeviceLock,
      { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
      rollback,
    ]);
    expect(
      await approveQrLogin(
        f.db,
        { id: "qr-request", suffix: "PQRS" },
        { ...auth, role: "staff" },
        auth.userId,
      ),
    ).toEqual({ kind: "unknown_target" });
    f.done();
  });
  test("approval needs a recent owner proof and the named owner phone", async () => {
    const changes: Row[] = [
      { totp_verified_at: iso(-5 * 60_000 - 1) },
      { totp_verified_at: null },
      { identifier: "+919999999999" },
    ];
    for (const changed of changes) {
      const f = database([
        ...approveReads({ ...pendingGrant, ...changed }),
        commit,
      ]);
      expect(
        await approveQrLogin(
          f.db,
          { id: "qr-request", suffix: "PQRS" },
          auth,
          auth.userId,
        ),
      ).toEqual({ kind: "unknown_target" });
      f.done();
    }
  });
  test("OTP polling requires the code without consuming guesses", async () => {
    const f = database([
      ...claimReads({ locked: { ...grant, claim_method: "otp" } }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
      reason: "otp_required",
    });
    f.done();
  });
  test("wrong OTP increments its attempt counter and commits without a session", async () => {
    const locked = {
      ...grant,
      claim_method: "otp",
      otp_hash: await loginOtpHash("qr-request", auth.userId, "123456"),
      otp_expires_at: iso(60_000),
    };
    const f = database([
      ...claimReads({ locked }),
      { query: /^update `qr_logins` set `otp_attempts` = 1/, changed: 1 },
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta, "654321")).toEqual({
      status: "pending",
      reason: "invalid_proof",
    });
    f.done();
  });
  test.each([
    { otp_attempts: 3, otp_expires_at: iso(60_000) },
    { otp_attempts: 0, otp_expires_at: iso(-1) },
  ])("expired or exhausted OTP cannot mint a session", async (change) => {
    const f = database([
      ...claimReads({
        locked: {
          ...grant,
          claim_method: "otp",
          otp_hash: "a".repeat(64),
          ...change,
        },
      }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta, "123456")).toEqual({
      status: "pending",
      reason: "otp_expired",
    });
    f.done();
  });
  test("a valid owner OTP still needs a live waiting device and one atomic session insert", async () => {
    const locked = {
      ...grant,
      claim_method: "otp",
      otp_hash: await loginOtpHash("qr-request", auth.userId, "123456"),
      otp_expires_at: iso(60_000),
    };
    const f = database([
      ...claimReads({ locked }),
      claimUpdate,
      sessionUser,
      { query: /^insert into `sessions`/, changed: 1 },
      commit,
    ]);
    expect((await claimQrLogin(f.db, code, hash, meta, "123456")).status).toBe(
      "ok",
    );
    f.done();
  });
  test("Telegram-approved owner OTP claims without an approving device or session", async () => {
    const locked = {
      ...grant,
      approval_method: "owner_telegram",
      approved_device_id: null,
      approved_session_id: null,
      claim_method: "otp",
      otp_hash: await loginOtpHash("qr-request", auth.userId, "123456"),
      otp_expires_at: iso(60_000),
    };
    const f = database([
      ...telegramClaimReads(locked),
      claimUpdate,
      sessionUser,
      {
        query: /^insert into `sessions`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("totp_verified_at");
          expect(query).toContain("'a-owner-device'");
        },
      },
      commit,
    ]);
    expect((await claimQrLogin(f.db, code, hash, meta, "123456")).status).toBe(
      "ok",
    );
    expect(
      f.queries.some(
        (query) => query.startsWith("select") && query.includes("`sessions`"),
      ),
    ).toBe(false);
    f.done();
  });
  test("owner info names the owner target and whether proof is ready", async () => {
    const f = database([
      { query: /^select .* from `qr_logins`.*limit/, row: grant },
      {
        query: /^select `name` from `users`.*`phone`/,
        row: { name: "Owner" },
      },
    ]);
    expect(await qrLoginInfo(f.db, { code })).toEqual({
      status: "approved",
      targetName: "Owner",
      deviceLabel: meta.label,
      purpose: "owner",
      requestedName: null,
      identifier: String(owner.phone),
      ownerProofReady: true,
    });
    f.done();
  });
  test.each(["staff", "owner_setup", "owner_recovery"])(
    "owner info never exposes a %s row",
    async (purpose) => {
      const f = database([
        {
          query: /^select .* from `qr_logins`.*limit/,
          row: { ...grant, purpose },
        },
      ]);
      expect(await qrLoginInfo(f.db, { code })).toEqual({
        status: "not_found",
        targetName: null,
        deviceLabel: null,
      });
      f.done();
    },
  );
});
