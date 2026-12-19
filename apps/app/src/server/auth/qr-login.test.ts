import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  approveQrLogin,
  claimQrLogin,
  createQrLogin,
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
  const named = /`[a-z_]+`\.`id` in \(([^)]*)\)/.exec(query)?.[1];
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
const ownerId = "00000000-0000-4000-8000-000000000001";
const staffId = "00000000-0000-4000-8000-000000000002";
const otherStaffId = "00000000-0000-4000-8000-000000000003";

const ownerAuth: AuthContext = {
  userId: ownerId,
  deviceId: "z-owner-device",
  sessionId: "owner-session",
  role: "super_admin",
  permissionVersion: 3,
};
const staffAuth: AuthContext = {
  userId: staffId,
  deviceId: "z-staff-device",
  sessionId: "staff-session",
  role: "staff",
  permissionVersion: 5,
};
const meta: DeviceMeta = {
  label: "Owner phone",
  platform: "android",
  installationId: "owner-waiting-installation",
};
const code = "ABCD-EFGH-JKMN-PQRS";
const hash = "c".repeat(64);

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
  role: "staff",
  status: "active",
  permission_version: 5,
  approved_by: ownerId,
  approved_at: iso(-10000),
};
const otherStaff: Row = {
  id: otherStaffId,
  name: "Other Staff",
  phone: "+919811111111",
  email: null,
  role: "staff",
  status: "active",
  permission_version: 2,
  approved_by: ownerId,
  approved_at: iso(-10000),
};

const waitingDevice: Row = {
  id: "a-owner-device",
  user_id: ownerId,
  installation_id: meta.installationId ?? null,
  label: meta.label,
  platform: meta.platform,
  user_agent: null,
  created_at: iso(-10000),
  last_seen_at: iso(),
  revoked_at: null,
};
const approvingDevice: Row = {
  id: ownerAuth.deviceId,
  user_id: ownerId,
  installation_id: "owner-approving-installation",
  label: "Owner laptop",
  platform: "web",
  user_agent: null,
  created_at: iso(-10000),
  last_seen_at: iso(),
  revoked_at: null,
};
const ownerSession: Row = {
  id: ownerAuth.sessionId,
  expires_at: iso(86_400_000),
  revoked_at: null,
  totp_verified_at: iso(-10000),
};

/** A pending QR sign-in row (claim_method "qr", the only QR-protocol kind). */
function qrRow(overrides: Row = {}): Row {
  return {
    id: "qr-request",
    code,
    claim_secret_hash: hash,
    device_label: meta.label,
    requested_name: null,
    device_platform: meta.platform,
    installation_id: meta.installationId ?? null,
    device_user_agent: null,
    purpose: "self",
    claim_method: "qr",
    target_user_id: null,
    target_permission_version: null,
    status: "pending",
    identifier: null,
    granted_to: null,
    approved_by: null,
    approved_at: null,
    approved_device_id: null,
    approved_session_id: null,
    approver_permission_version: null,
    approval_method: null,
    totp_verified_at: null,
    otp_hash: null,
    otp_attempts: 0,
    otp_expires_at: null,
    otp_sent_at: null,
    claimed_at: null,
    expires_at: iso(600_000),
    created_at: iso(-2000),
    ...overrides,
  };
}

/** An approved QR row ready to claim. */
function approvedQrRow(overrides: Row = {}): Row {
  return qrRow({
    status: "approved",
    purpose: "owner",
    identifier: String(owner.phone),
    target_user_id: ownerId,
    target_permission_version: 3,
    granted_to: ownerId,
    approved_by: ownerId,
    approved_at: iso(-1000),
    approved_device_id: ownerAuth.deviceId,
    approved_session_id: ownerAuth.sessionId,
    approver_permission_version: 3,
    approval_method: "session",
    ...overrides,
  });
}

const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const rollback: Step = { query: /^ROLLBACK$/ };
const initial = (row: Row): Step => ({
  query: /^select .* from `qr_logins`.*limit/,
  row,
});
const ownerSetting: Step = {
  query: /^select .* from `app_settings`/,
  row: { value: ownerId },
};
/** One statement locks the approver and the target together, in id order. */
const usersLock = (rows: Row[]): Step => ({
  query: /^select .* from `users`.*for update$/,
  rows,
});
const approvingDeviceLock: Step = {
  query: /^select .* from `devices`.*for update$/,
  row: approvingDevice,
};
const sessionLock = (row: Row = ownerSession): Step => ({
  query: /^select .* from `sessions`.*for update$/,
  row,
});
/** Every requested device locks in one ascending statement, never one each. */
const devicesLock = (rows: Row[]): Step => ({
  query:
    /^select .* from `devices` where `devices`\.`id` in \([^)]*\) order by `devices`\.`id` asc for update$/,
  rows,
});
const qrRowLock = (row: Row): Step => ({
  query: /^select .* from `qr_logins`.*for update$/,
  row,
});
const claimUpdate: Step = {
  query: /^update `qr_logins` set `claimed_at`/,
  changed: 1,
};
const sessionUser = (role: string): Step => ({
  query: /^select `role`, `status` from `users`/,
  row: { role, status: "active" },
});

describe("QR code normalization", () => {
  test("normalized codes accept separators and reject injected punctuation", async () => {
    expect(normalizeQrCode("abcd efgh jkmn pqrs")).toBe(code);
    expect(normalizeQrCode("ABCD<script>EFGH-JKMN-PQRS")).toBe("");
    const f = database([]);
    expect(await claimQrLogin(f.db, "bad", hash, meta)).toEqual({
      status: "not_found",
    });
    f.done();
  });
});

describe("createQrLogin: server-derived purpose", () => {
  test("an unbound request (no identifier) derives purpose self", async () => {
    const f = database([
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("'self'");
          expect(query).toContain("'pending'");
        },
      },
    ]);
    const result = await createQrLogin(f.db, null, hash, meta);
    expect(normalizeQrCode(result.code)).toBe(result.code);
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
    f.done();
  });

  test("a named super admin derives purpose owner", async () => {
    const f = database([
      { query: /from `users`/, row: { id: ownerId, role: "super_admin" } },
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (query) => expect(query).toContain("'owner'"),
      },
    ]);
    await createQrLogin(
      f.db,
      { type: "phone", value: String(owner.phone) },
      hash,
      meta,
    );
    f.done();
  });

  test("a named staff account derives purpose staff", async () => {
    const f = database([
      { query: /from `users`/, row: { id: staffId, role: "staff" } },
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (query) => expect(query).toContain("'staff'"),
      },
    ]);
    await createQrLogin(
      f.db,
      { type: "phone", value: String(staff.phone) },
      hash,
      meta,
    );
    f.done();
  });

  test("an unknown identifier still derives a purpose without revealing the account", async () => {
    const f = database([
      { query: /from `users`/ },
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (query) => expect(query).toContain("'staff'"),
      },
    ]);
    await createQrLogin(
      f.db,
      { type: "phone", value: "+919999999999" },
      hash,
      meta,
    );
    f.done();
  });
});

describe("approveQrLogin: follow-up 2A approval matrix", () => {
  /**
   * Query order inside approveQrLogin's transaction:
   *   1. SELECT qr_logins (initial, non-locking)
   *   2. SELECT users (findUserByIdentifier, non-locking): only when identifier set
   *   3. SELECT users FOR UPDATE (lockUsers: approver + target, id order)
   *   4. SELECT devices FOR UPDATE (lockSessionAuthority)
   *   5. SELECT sessions FOR UPDATE (lockSessionAuthority)
   *   6. SELECT app_settings (configuredOwnerId)
   *   7. SELECT qr_logins FOR UPDATE (re-read under row lock)
   *   8. UPDATE qr_logins
   * Early returns commit; AuthorizationError from the matrix rolls back.
   */
  function approveReads(
    row: Row,
    actor: Row,
    target: Row,
    session: Row = ownerSession,
    device: Row = approvingDevice,
  ): Step[] {
    const steps: Step[] = [begin, initial(row)];
    if (row.identifier) {
      steps.push({
        query: /^select .* from `users`.*limit 1$/,
        row: {
          id: target.id,
          name: target.name,
          role: target.role,
          status: target.status,
          permission_version: target.permission_version,
        },
      });
    }
    steps.push(
      usersLock(
        [actor, target].sort((a, b) =>
          String(a.id).localeCompare(String(b.id)),
        ),
      ),
      { query: /^select .* from `devices`.*for update$/, row: device },
      sessionLock(session),
      ownerSetting,
      qrRowLock(row),
    );
    return steps;
  }

  test("unbound (self) request: any active user approves their own account", async () => {
    const row = qrRow({ purpose: "self", identifier: null });
    const staffSession: Row = {
      id: staffAuth.sessionId,
      expires_at: null,
      revoked_at: null,
      totp_verified_at: null,
    };
    const staffDevice: Row = {
      ...approvingDevice,
      id: staffAuth.deviceId,
      user_id: staffId,
    };
    const f = database([
      ...approveReads(row, staff, staff, staffSession, staffDevice),
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain(`'${staffId}'`);
          expect(query).toContain("'session'");
        },
      },
      commit,
    ]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      staffAuth,
    );
    expect(result).toMatchObject({
      kind: "ok",
      grantedTo: staffId,
      grantedSelf: true,
    });
    f.done();
  });

  test("named owner self-request: the owner approves their own account", async () => {
    const row = qrRow({
      purpose: "owner",
      identifier: String(owner.phone),
    });
    const f = database([
      ...approveReads(row, owner, owner),
      { query: /^update `qr_logins`/, changed: 1 },
      commit,
    ]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "PQRS" },
      ownerAuth,
    );
    expect(result).toMatchObject({
      kind: "ok",
      grantedTo: ownerId,
      grantedSelf: true,
    });
    f.done();
  });

  test("named staff request: the same staff user approves their own account", async () => {
    const row = qrRow({
      purpose: "staff",
      identifier: String(staff.phone),
    });
    const staffSession: Row = {
      id: staffAuth.sessionId,
      expires_at: null,
      revoked_at: null,
      totp_verified_at: null,
    };
    const staffDevice: Row = {
      ...approvingDevice,
      id: staffAuth.deviceId,
      user_id: staffId,
    };
    const f = database([
      ...approveReads(row, staff, staff, staffSession, staffDevice),
      { query: /^update `qr_logins`/, changed: 1 },
      commit,
    ]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      staffAuth,
    );
    expect(result).toMatchObject({
      kind: "ok",
      grantedTo: staffId,
      grantedSelf: true,
    });
    f.done();
  });

  test("named staff request: the configured owner approves a staff account", async () => {
    const row = qrRow({
      purpose: "staff",
      identifier: String(staff.phone),
    });
    const f = database([
      ...approveReads(row, owner, staff),
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain(`'${staffId}'`);
          expect(query).toContain(`'${ownerId}'`);
        },
      },
      commit,
    ]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      ownerAuth,
    );
    expect(result).toMatchObject({
      kind: "ok",
      grantedTo: staffId,
      grantedSelf: false,
    });
    f.done();
  });

  test("named staff request: a different staff user cannot approve", async () => {
    const row = qrRow({
      purpose: "staff",
      identifier: String(staff.phone),
    });
    const otherAuth: AuthContext = {
      userId: otherStaffId,
      deviceId: "z-other-device",
      sessionId: "other-session",
      role: "staff",
      permissionVersion: 2,
    };
    const f = database([
      begin,
      initial(row),
      {
        query: /^select .* from `users`.*limit 1$/,
        row: {
          id: staffId,
          name: "Staff",
          role: "staff",
          status: "active",
          permission_version: 5,
        },
      },
      usersLock(
        [otherStaff, staff].sort((a, b) =>
          String(a.id).localeCompare(String(b.id)),
        ),
      ),
      {
        query: /^select .* from `devices`.*for update$/,
        row: {
          ...approvingDevice,
          id: "z-other-device",
          user_id: otherStaffId,
        },
      },
      sessionLock({
        id: "other-session",
        expires_at: null,
        revoked_at: null,
        totp_verified_at: null,
      }),
      ownerSetting,
      rollback,
    ]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      otherAuth,
    );
    expect(result).toEqual({ kind: "forbidden" });
    f.done();
  });

  test("named owner request: a staff user cannot approve the owner", async () => {
    const row = qrRow({
      purpose: "owner",
      identifier: String(owner.phone),
    });
    const f = database([
      begin,
      initial(row),
      {
        query: /^select .* from `users`.*limit 1$/,
        row: {
          id: ownerId,
          name: "Owner",
          role: "super_admin",
          status: "active",
          permission_version: 3,
        },
      },
      usersLock(
        [owner, staff].sort((a, b) => String(a.id).localeCompare(String(b.id))),
      ),
      {
        query: /^select .* from `devices`.*for update$/,
        row: { ...approvingDevice, id: "z-staff-device", user_id: staffId },
      },
      sessionLock({
        id: staffAuth.sessionId,
        expires_at: null,
        revoked_at: null,
        totp_verified_at: null,
      }),
      ownerSetting,
      rollback,
    ]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      staffAuth,
    );
    expect(result).toEqual({ kind: "forbidden" });
    f.done();
  });

  test("named owner request: the configured owner cannot cross-approve another super admin", async () => {
    const otherAdmin: Row = {
      ...owner,
      id: "00000000-0000-4000-8000-000000000009",
      phone: "+919822222222",
    };
    const row = qrRow({
      purpose: "owner",
      identifier: String(otherAdmin.phone),
    });
    const f = database([
      begin,
      initial(row),
      {
        query: /^select .* from `users`.*limit 1$/,
        row: {
          id: otherAdmin.id,
          name: "Other",
          role: "super_admin",
          status: "active",
          permission_version: 3,
        },
      },
      usersLock(
        [owner, otherAdmin].sort((a, b) =>
          String(a.id).localeCompare(String(b.id)),
        ),
      ),
      approvingDeviceLock,
      sessionLock(),
      ownerSetting,
      rollback,
    ]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      ownerAuth,
    );
    expect(result).toEqual({ kind: "forbidden" });
    f.done();
  });

  test("a wrong 4-character suffix is rejected timing-safely", async () => {
    const row = qrRow({ purpose: "self", identifier: null });
    // The suffix check happens on the initial read; the early return commits.
    const f = database([begin, initial(row), commit]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "XXXX" },
      ownerAuth,
    );
    expect(result).toEqual({ kind: "code_mismatch" });
    f.done();
  });

  test("an already-approved row reports already_approved", async () => {
    const row = approvedQrRow();
    const f = database([begin, initial(row), commit]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      ownerAuth,
    );
    expect(result).toEqual({ kind: "already_approved" });
    f.done();
  });

  test("an expired row reports expired", async () => {
    const row = qrRow({ expires_at: iso(-1) });
    const f = database([begin, initial(row), commit]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      ownerAuth,
    );
    expect(result).toEqual({ kind: "expired" });
    f.done();
  });

  test.each(["owner_proof", "owner_setup"] as const)(
    "a %s row is never approvable through the QR protocol",
    async (purpose) => {
      const row = qrRow({ purpose, claim_method: "otp" });
      const f = database([begin, initial(row), commit]);
      const result = await approveQrLogin(
        f.db,
        { id: "qr-request", suffix: "pqrs" },
        ownerAuth,
      );
      expect(result).toEqual({ kind: "not_found" });
      f.done();
    },
  );

  test("a named request for an unknown identifier is forbidden", async () => {
    const row = qrRow({
      purpose: "staff",
      identifier: "+919999999999",
    });
    const f = database([
      begin,
      initial(row),
      { query: /^select .* from `users`.*limit 1$/ },
      commit,
    ]);
    const result = await approveQrLogin(
      f.db,
      { id: "qr-request", suffix: "pqrs" },
      ownerAuth,
    );
    expect(result).toEqual({ kind: "forbidden" });
    f.done();
  });
});

describe("claimQrLogin: QR protocol only", () => {
  function claimReads(
    options: {
      initialRow?: Row;
      lockedRow?: Row;
      actor?: Row;
      target?: Row;
      session?: Row;
      existingDevice?: boolean;
    } = {},
  ): Step[] {
    const initialRow = options.initialRow ?? approvedQrRow();
    const lockedRow = options.lockedRow ?? initialRow;
    const actor = options.actor ?? owner;
    const target = options.target ?? owner;
    return [
      initial(initialRow),
      begin,
      usersLock(
        [actor, target].sort((a, b) =>
          String(a.id).localeCompare(String(b.id)),
        ),
      ),
      ownerSetting,
      {
        query: /^select `id` from `devices`.*`installation_id`.*limit/,
        row:
          options.existingDevice === false
            ? undefined
            : { id: waitingDevice.id },
      },
      devicesLock(
        options.existingDevice === false
          ? [approvingDevice]
          : [waitingDevice, approvingDevice],
      ),
      sessionLock(options.session),
      qrRowLock(lockedRow),
    ];
  }

  test("wrong claim secret cannot mutate the request", async () => {
    const f = database([initial(approvedQrRow())]);
    expect(await claimQrLogin(f.db, code, "d".repeat(64), meta)).toEqual({
      status: "pending",
      reason: "invalid_proof",
    });
    f.done();
  });

  test("changed installation is rejected before authority work", async () => {
    const f = database([initial(approvedQrRow())]);
    expect(
      await claimQrLogin(f.db, code, hash, {
        ...meta,
        installationId: "other-installation-id",
      }),
    ).toEqual({ status: "pending", reason: "invalid_proof" });
    f.done();
  });

  test("a successful claim mints a session for the target account", async () => {
    const f = database([
      ...claimReads(),
      claimUpdate,
      sessionUser("super_admin"),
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
    expect(result.userId).toBe(ownerId);
    expect(result.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(f.queries.join("\n")).not.toContain(result.session.token);
    f.done();
  });

  test("a missing waiting device is created from immutable request metadata", async () => {
    const f = database([
      ...claimReads({ existingDevice: false }),
      claimUpdate,
      sessionUser("super_admin"),
      {
        query: /^insert into `devices`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain(`'${ownerId}'`);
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

  test.each(["owner_proof", "owner_setup"] as const)(
    "claimQrLogin rejects a %s row",
    async (purpose) => {
      const row = approvedQrRow({ purpose, claim_method: "otp" });
      const f = database([initial(row)]);
      expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
        status: "not_found",
      });
      f.done();
    },
  );

  test("claimQrLogin rejects an owner_otp approval row (unified owner sign-in)", async () => {
    const row = approvedQrRow({
      purpose: "owner",
      claim_method: "otp",
      approval_method: "owner_otp",
      approved_device_id: null,
      approved_session_id: null,
    });
    const f = database([initial(row)]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "not_found",
    });
    f.done();
  });

  test("a pending (unapproved) row reports pending", async () => {
    const row = qrRow({ purpose: "self", identifier: null });
    const f = database([initial(row)]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });

  test("an expired row reports expired", async () => {
    const row = approvedQrRow({ expires_at: iso(-1) });
    const f = database([initial(row)]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "expired",
    });
    f.done();
  });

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

  test("permission version change between approval and claim fails", async () => {
    const f = database([
      ...claimReads({
        lockedRow: approvedQrRow({ target_permission_version: 2 }),
      }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
});

describe("qrLoginInfo", () => {
  test("names the requesting device and the target account for a named request", async () => {
    const row = approvedQrRow();
    const f = database([
      { query: /^select .* from `qr_logins`.*limit/, row },
      {
        query: /^select .* from `users`.*`phone`/,
        row: {
          id: ownerId,
          name: "Owner",
          role: "super_admin",
          status: "active",
          permission_version: 3,
        },
      },
    ]);
    expect(await qrLoginInfo(f.db, { code })).toEqual({
      status: "approved",
      targetName: "Owner",
      deviceLabel: meta.label,
      purpose: "owner",
      requestedName: null,
      identifier: String(owner.phone),
    });
    f.done();
  });

  test("an unbound request shows no target name", async () => {
    const row = qrRow({ purpose: "self", identifier: null });
    const f = database([{ query: /^select .* from `qr_logins`.*limit/, row }]);
    expect(await qrLoginInfo(f.db, { code })).toEqual({
      status: "pending",
      targetName: null,
      deviceLabel: meta.label,
      purpose: "self",
      requestedName: null,
      identifier: null,
    });
    f.done();
  });

  test.each(["owner_proof", "owner_setup"] as const)(
    "info never exposes a %s row",
    async (purpose) => {
      const f = database([
        {
          query: /^select .* from `qr_logins`.*limit/,
          row: qrRow({ purpose, claim_method: "otp" }),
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

  test("an expired row reports expired", async () => {
    const f = database([
      {
        query: /^select .* from `qr_logins`.*limit/,
        row: qrRow({ expires_at: iso(-1) }),
      },
    ]);
    expect(await qrLoginInfo(f.db, { code })).toEqual({
      status: "expired",
      targetName: null,
      deviceLabel: null,
    });
    f.done();
  });
});
