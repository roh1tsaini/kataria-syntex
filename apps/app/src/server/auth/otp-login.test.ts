import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { claimLogin, listLoginCodes, startLogin } from "./otp-login";
import { sealLoginCode } from "./otp-crypto";
import { loginOtpHash } from "./qr-login";
import type { AuthContext } from "./session";
import { AuthFlowError, AuthorizationError } from "./errors";
import { sha256Hex } from "../lib/token";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  changed?: number;
  error?: { code: string; message: string };
  inspect?: (query: string) => void;
};
function database(steps: Step[]) {
  let index = 0;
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
        throw new Error("bad_fixture");
      const step = steps[index++];
      if (!step || !step.query.test(body.query))
        throw new Error(`unexpected statement ${body.query}`);
      step.inspect?.(body.query);
      const fields =
        /^select (.+?) from /i
          .exec(body.query)?.[1]
          ?.split(", ")
          .map(
            (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
          ) ?? [];
      return Response.json(
        step.error ?? {
          rows: (step.rows ?? (step.row ? [step.row] : [])).map((row) =>
            fields.map((name) =>
              row[name] == null ? null : String(row[name]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof step.row?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        {
          status: step.error ? 400 : 200,
          headers: { "TiDB-Session": "otp-login-test" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(index).toBe(steps.length),
  };
}

const now = Date.now();
const iso = (delta = 0) => new Date(now + delta).toISOString();
const ownerId = "00000000-0000-4000-8000-000000000001";
const staffId = "00000000-0000-4000-8000-000000000002";
const requestId = "10000000-0000-4000-8000-000000000001";
const claimSecret = "A".repeat(43);
const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const meta = {
  installationId: "installation-12345678",
  platform: "web",
  label: "Office browser",
};
const proof = { requestId, claimSecret };
const claimProof = { requestId, claimSecret, ticket: "test-ticket" };
const begin = { query: /^BEGIN$/i };
const commit = { query: /^COMMIT$/i };
const rollback = { query: /^ROLLBACK$/i };

const ownerUser: Row = {
  id: ownerId,
  name: "Owner",
  phone: "+919987654321",
  email: null,
  role: "super_admin",
  status: "active",
  permission_version: 1,
  approved_by: ownerId,
  approved_at: iso(-10000),
};
const staffUser: Row = {
  id: staffId,
  name: "Operator",
  phone: "+919876543210",
  email: null,
  role: "staff",
  status: "active",
  permission_version: 1,
  approved_by: ownerId,
  approved_at: iso(-10000),
};
const pendingOwnerUser: Row = {
  id: ownerId,
  name: "Super Admin",
  phone: "+919987654321",
  email: null,
  role: "staff",
  status: "pending",
  permission_version: 1,
  approved_by: null,
  approved_at: null,
};
const ownerSetting: Step = {
  query: /from `app_settings`/,
  row: { value: ownerId },
};

/** Hash a staff code the same way otp-login.ts does. */
async function staffCodeHash(otp: string): Promise<string> {
  return sha256Hex(
    JSON.stringify(["staff-login", requestId, claimSecret, otp]),
  );
}

/** Hash an owner code the same way otp-login.ts does. */
async function ownerCodeHash(otp: string): Promise<string> {
  return sha256Hex(
    JSON.stringify(["owner-login", requestId, claimSecret, otp]),
  );
}

async function staffLoginRow(overrides: Row = {}): Promise<Row> {
  return {
    id: requestId,
    user_id: staffId,
    permission_version: 1,
    identifier_hash: await sha256Hex("phone:+919876543210"),
    budget_key: "budget-key",
    claim_secret_hash: await sha256Hex(claimSecret),
    installation_id: meta.installationId,
    device_label: meta.label,
    otp_hash: await staffCodeHash("12345678"),
    encrypted_otp: "sealed",
    attempts: 0,
    consumed_at: null,
    created_at: iso(-1000),
    expires_at: iso(240_000),
    ...overrides,
  };
}

async function ownerLoginRow(overrides: Row = {}): Promise<Row> {
  return {
    id: requestId,
    code: "ABCD-EFGH-JKMN-PQRS",
    claim_secret_hash: await sha256Hex(claimSecret),
    device_label: meta.label,
    requested_name: null,
    device_platform: meta.platform,
    installation_id: meta.installationId,
    device_user_agent: null,
    purpose: "owner",
    claim_method: "otp",
    target_user_id: ownerId,
    target_permission_version: 1,
    status: "approved",
    identifier: "+919987654321",
    granted_to: ownerId,
    approved_by: ownerId,
    approved_at: iso(-1000),
    approved_device_id: null,
    approved_session_id: null,
    approver_permission_version: 1,
    approval_method: "owner_otp",
    otp_hash: await ownerCodeHash("12345678"),
    otp_attempts: 0,
    otp_expires_at: iso(240_000),
    otp_sent_at: iso(-1000),
    totp_verified_at: null,
    claimed_at: null,
    expires_at: iso(240_000),
    created_at: iso(-1000),
    ...overrides,
  };
}

describe("unified OTP start", () => {
  test("active staff gets an 8-digit code with a staff delivery notification", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: staffId } },
      ownerSetting,
      begin,
      { query: /from `users`.*for update/, row: staffUser },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `qr_logins`.*for update/ },
      { query: /from `staff_logins`.*budget_key.*limit.*for update/ },
      {
        query: /^insert into `staff_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain(`'${staffId}'`);
          expect(sql).not.toContain("'sealed'");
        },
      },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { ...proof, identifier: "9876543210" },
      meta,
      key,
    );
    expect(result.requestId).toBe(requestId);
    expect(result.notification?.kind).toBe("staff");
    if (result.notification?.kind === "staff") {
      expect(result.notification.otp).toMatch(/^\d{8}$/);
      expect(result.notification.name).toBe("Operator");
    }
    expect(Date.parse(result.expiresAt) - Date.now()).toBeGreaterThan(295_000);
    fixture.done();
  });

  test("active configured owner gets an owner delivery via qr_logins purpose=owner", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: ownerId } },
      ownerSetting,
      begin,
      { query: /from `users`.*for update/, row: ownerUser },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `qr_logins`.*for update/ },
      { query: /from `qr_logins`.*purpose.*limit.*for update/ },
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'owner'");
          expect(sql).toContain("'otp'");
          expect(sql).toContain("'owner_otp'");
          expect(sql).toContain(`'${ownerId}'`);
        },
      },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'owner.otp.issue'");
          expect(sql).not.toContain("12345678");
        },
      },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { ...proof, identifier: "+919987654321" },
      meta,
      key,
    );
    expect(result.notification?.kind).toBe("owner");
    if (result.notification?.kind === "owner") {
      expect(result.notification.otp).toMatch(/^\d{8}$/);
    }
    fixture.done();
  });

  test("unknown identifier gets the identical generic shape with notification null", async () => {
    const fixture = database([
      { query: /from `users`/ },
      ownerSetting,
      begin,
      { query: /from `users`.*for update/ },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `qr_logins`.*for update/ },
      { query: /from `staff_logins`.*limit.*for update/ },
      { query: /^insert into `staff_logins`/, changed: 1 },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { ...proof, identifier: "9999999999" },
      meta,
      key,
    );
    expect(result.requestId).toBe(requestId);
    expect(result.notification).toBeNull();
    expect(typeof result.expiresAt).toBe("string");
    fixture.done();
  });

  test("disabled staff gets the identical generic shape with notification null", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: staffId } },
      ownerSetting,
      begin,
      {
        query: /from `users`.*for update/,
        row: { ...staffUser, status: "disabled" },
      },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `qr_logins`.*for update/ },
      { query: /from `staff_logins`.*limit.*for update/ },
      { query: /^insert into `staff_logins`/, changed: 1 },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { ...proof, identifier: "9876543210" },
      meta,
      key,
    );
    expect(result.notification).toBeNull();
    fixture.done();
  });

  test("a non-configured super admin gets the generic unknown path, never the owner path", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: "other-admin" } },
      ownerSetting,
      begin,
      {
        query: /from `users`.*for update/,
        row: { ...ownerUser, id: "other-admin" },
      },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `qr_logins`.*for update/ },
      { query: /from `staff_logins`.*limit.*for update/ },
      { query: /^insert into `staff_logins`/, changed: 1 },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { ...proof, identifier: "+919987654321" },
      meta,
      key,
    );
    expect(result.notification).toBeNull();
    fixture.done();
  });

  test("same request reuses expiry without new insert or notification", async () => {
    const row = await staffLoginRow();
    const fixture = database([
      { query: /from `users`/, row: { id: staffId } },
      ownerSetting,
      begin,
      { query: /from `users`.*for update/, row: staffUser },
      { query: /from `staff_logins`.*for update/, row },
      { query: /from `qr_logins`.*for update/ },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { ...proof, identifier: "9876543210" },
      meta,
      key,
    );
    expect(result.expiresAt).toBe(String(row.expires_at));
    expect(result.notification).toBeNull();
    fixture.done();
  });

  test.each([
    ["consumed", { consumed_at: iso() }],
    ["expired", { expires_at: "2000-01-01T00:00:00.000Z" }],
    ["guess-exhausted", { attempts: 5 }],
  ] as const)(
    "repeating the start of a %s staff request is rejected",
    async (_name, changes) => {
      const row = await staffLoginRow(changes);
      const fixture = database([
        { query: /from `users`/, row: { id: staffId } },
        ownerSetting,
        begin,
        { query: /from `users`.*for update/, row: staffUser },
        { query: /from `staff_logins`.*for update/, row },
        { query: /from `qr_logins`.*for update/ },
        rollback,
      ]);
      await expect(
        startLogin(
          fixture.db,
          { ...proof, identifier: "9876543210" },
          meta,
          key,
        ),
      ).rejects.toMatchObject({ code: "invalid_code", status: 400 });
      fixture.done();
    },
  );

  test("the per-account budget blocks a sixth request", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: staffId } },
      ownerSetting,
      begin,
      { query: /from `users`.*for update/, row: staffUser },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `qr_logins`.*for update/ },
      {
        query: /from `staff_logins`.*budget_key.*limit.*for update/,
        rows: Array.from({ length: 5 }, (_, index) => ({
          id: `prior-${index}`,
        })),
      },
      rollback,
    ]);
    await expect(
      startLogin(fixture.db, { ...proof, identifier: "9876543210" }, meta, key),
    ).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    fixture.done();
  });

  test("a request id present in both tables is refused as protocol confusion", async () => {
    const staffRow = await staffLoginRow();
    const ownerRow = await ownerLoginRow();
    const fixture = database([
      { query: /from `users`/, row: { id: staffId } },
      ownerSetting,
      begin,
      { query: /from `users`.*for update/, row: staffUser },
      { query: /from `staff_logins`.*for update/, row: staffRow },
      { query: /from `qr_logins`.*for update/, row: ownerRow },
      rollback,
    ]);
    await expect(
      startLogin(fixture.db, { ...proof, identifier: "9876543210" }, meta, key),
    ).rejects.toMatchObject({ code: "invalid_code", status: 400 });
    fixture.done();
  });
});

describe("unified OTP claim: staff path", () => {
  test.each([
    ["expired", { expires_at: "2000-01-01T00:00:00.000Z" }],
    ["consumed", { consumed_at: iso() }],
    ["guess budget exhausted", { attempts: 5 }],
    ["permissions changed", { permission_version: 2 }],
  ] as const)("%s challenge cannot mint a session", async (_name, changes) => {
    const row = await staffLoginRow(changes);
    const fixture = database([
      { query: /from `staff_logins`/, row },
      { query: /from `qr_logins`/ },
      begin,
      { query: /from `users`.*for update/, row: staffUser },
      { query: /from `staff_logins`.*for update/, row },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("wrong code spends one attempt under compare-and-set without a session", async () => {
    const row = await staffLoginRow();
    const fixture = database([
      { query: /from `staff_logins`/, row },
      { query: /from `qr_logins`/ },
      begin,
      { query: /from `users`.*for update/, row: staffUser },
      { query: /from `staff_logins`.*for update/, row },
      {
        query: /^update `staff_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`attempts` = 0");
          expect(sql).toContain("`consumed_at` is null");
        },
      },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "87654321" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("one successful claim consumes the code and issues a session", async () => {
    const row = await staffLoginRow();
    const fixture = database([
      { query: /from `staff_logins`/, row },
      { query: /from `qr_logins`/ },
      begin,
      { query: /from `users`.*for update/, row: staffUser },
      { query: /from `staff_logins`.*for update/, row },
      {
        query: /^update `staff_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`consumed_at`");
          expect(sql).toContain("`encrypted_otp` = null");
        },
      },
      { query: /from `devices`.*for update/ },
      { query: /from `users`/, row: { role: "staff", status: "active" } },
      { query: /^insert into `devices`/, changed: 1 },
      { query: /^insert into `sessions`/, changed: 1 },
      commit,
    ]);
    const result = await claimLogin(
      fixture.db,
      { ...claimProof, code: "12345678" },
      meta,
    );
    expect(result?.kind).toBe("staff");
    expect(result?.userId).toBe(staffId);
    expect(result?.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result?.newDevice).toBe(true);
    fixture.done();
  });

  test("a lost conditional claim cannot issue a second session", async () => {
    const row = await staffLoginRow();
    const fixture = database([
      { query: /from `staff_logins`/, row },
      { query: /from `qr_logins`/ },
      begin,
      { query: /from `users`.*for update/, row: staffUser },
      { query: /from `staff_logins`.*for update/, row },
      { query: /^update `staff_logins`/, changed: 0 },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });
});

describe("unified OTP claim: owner path", () => {
  test("owner OTP claim stamps ownerProofVerifiedAt and returns kind owner", async () => {
    const row = await ownerLoginRow();
    const fixture = database([
      { query: /from `staff_logins`/ },
      { query: /from `qr_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: ownerUser },
      { query: /from `qr_logins`.*for update/, row },
      ownerSetting,
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`claimed_at`");
          expect(sql).toContain("`status` = 'claimed'");
        },
      },
      { query: /from `devices`.*for update/ },
      {
        query: /from `users`/,
        row: { role: "super_admin", status: "active" },
      },
      { query: /^insert into `devices`/, changed: 1 },
      {
        query: /^insert into `sessions`/,
        changed: 1,
        inspect: (sql) => {
          // The owner proof stamp rides the legacy totp_verified_at column.
          expect(sql).toContain("`totp_verified_at`");
        },
      },
      commit,
    ]);
    const result = await claimLogin(
      fixture.db,
      { ...claimProof, code: "12345678" },
      meta,
    );
    expect(result?.kind).toBe("owner");
    expect(result?.userId).toBe(ownerId);
    expect(result?.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    fixture.done();
  });

  test("wrong owner code increments otp_attempts without a session", async () => {
    const row = await ownerLoginRow();
    const fixture = database([
      { query: /from `staff_logins`/ },
      { query: /from `qr_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: ownerUser },
      { query: /from `qr_logins`.*for update/, row },
      ownerSetting,
      {
        query: /^update `qr_logins` set `otp_attempts`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`otp_attempts` = 0"),
      },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "87654321" }, meta),
    ).toBeNull();
    fixture.done();
  });

  // For guard-clause rejections the big if condition short-circuits before
  // configuredOwnerId, so no app_settings query is issued; the early null
  // return still commits the transaction.
  test.each([
    ["expired", { expires_at: "2000-01-01T00:00:00.000Z" }],
    ["otp expired", { otp_expires_at: "2000-01-01T00:00:00.000Z" }],
    ["guess exhausted", { otp_attempts: 5 }],
    ["already claimed", { claimed_at: iso() }],
  ] as const)("%s owner row cannot mint a session", async (_name, changes) => {
    const row = await ownerLoginRow(changes);
    const fixture = database([
      { query: /from `staff_logins`/ },
      { query: /from `qr_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: ownerUser },
      { query: /from `qr_logins`.*for update/, row },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("permission-changed owner row is rejected before the owner setting read", async () => {
    const row = await ownerLoginRow({ target_permission_version: 2 });
    // target.permissionVersion !== row.targetPermissionVersion short-circuits
    // the guard before configuredOwnerId is evaluated.
    const fixture = database([
      { query: /from `staff_logins`/ },
      { query: /from `qr_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: ownerUser },
      { query: /from `qr_logins`.*for update/, row },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });
});

describe("protocol confusion guards", () => {
  test.each(["self", "staff"] as const)(
    "claimLogin rejects a QR-protocol row with purpose %s",
    async (purpose) => {
      const row = await ownerLoginRow({
        purpose,
        claim_method: "qr",
        approval_method: "session",
      });
      const fixture = database([
        { query: /from `staff_logins`/ },
        { query: /from `qr_logins`/, row },
      ]);
      expect(
        await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
      ).toBeNull();
      fixture.done();
    },
  );

  test("claimLogin rejects an owner_proof row", async () => {
    const row = await ownerLoginRow({
      purpose: "owner_proof",
      approval_method: null,
      status: "pending",
    });
    const fixture = database([
      { query: /from `staff_logins`/ },
      { query: /from `qr_logins`/, row },
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("claimLogin rejects an owner_setup row for an active user", async () => {
    const row = await ownerLoginRow({
      purpose: "owner_setup",
      approval_method: null,
      status: "pending",
    });
    const fixture = database([
      { query: /from `staff_logins`/ },
      { query: /from `qr_logins`/, row },
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("claimLogin rejects an id present in both tables", async () => {
    const staffRow = await staffLoginRow();
    const ownerRow = await ownerLoginRow();
    const fixture = database([
      { query: /from `staff_logins`/, row: staffRow },
      { query: /from `qr_logins`/, row: ownerRow },
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("claimLogin returns null for an unknown request id", async () => {
    const fixture = database([
      { query: /from `staff_logins`/ },
      { query: /from `qr_logins`/ },
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });
});

describe("blank-DB /setup activation end-to-end", () => {
  test("startLogin binds the pending owner challenge without minting a delivery code", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: ownerId } },
      ownerSetting,
      begin,
      { query: /from `users`.*for update/, row: pendingOwnerUser },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `qr_logins`.*for update/ },
      { query: /from `staff_logins`.*limit.*for update/ },
      {
        query: /^insert into `staff_logins`/,
        changed: 1,
        inspect: (sql) => {
          // Bound to the pending owner, but no encrypted code for delivery.
          expect(sql).toContain(`'${ownerId}'`);
          expect(sql).toContain("null");
        },
      },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { ...proof, identifier: "+919987654321" },
      meta,
      key,
    );
    // Identical to an unknown identifier: no notification, no code revealed.
    expect(result.notification).toBeNull();
    expect(result.requestId).toBe(requestId);
    fixture.done();
  });

  test("claimLogin verifies the setup row hash, activates the owner, and stamps the proof", async () => {
    const setupRowId = "20000000-0000-4000-8000-000000000001";
    const setupCode = "87654321";
    const challengeRow = await staffLoginRow({
      user_id: ownerId,
      encrypted_otp: null,
    });
    const setupRow: Row = {
      id: setupRowId,
      code: "ABCD-EFGH-JKMN-PQRS",
      claim_secret_hash: "",
      device_label: "",
      requested_name: null,
      device_platform: "",
      installation_id: null,
      device_user_agent: null,
      purpose: "owner_setup",
      claim_method: "otp",
      target_user_id: ownerId,
      target_permission_version: null,
      status: "pending",
      identifier: "+919987654321",
      granted_to: null,
      approved_by: null,
      approved_at: null,
      approved_device_id: null,
      approved_session_id: null,
      approver_permission_version: null,
      approval_method: null,
      otp_hash: await loginOtpHash(setupRowId, ownerId, setupCode),
      otp_attempts: 0,
      otp_expires_at: iso(240_000),
      otp_sent_at: iso(-1000),
      totp_verified_at: null,
      claimed_at: null,
      expires_at: iso(240_000),
      created_at: iso(-1000),
    };
    const fixture = database([
      { query: /from `staff_logins`/, row: challengeRow },
      { query: /from `qr_logins`/ },
      begin,
      { query: /from `users`.*for update/, row: pendingOwnerUser },
      { query: /from `staff_logins`.*for update/, row: challengeRow },
      ownerSetting,
      { query: /from `qr_logins`.*owner_setup.*for update/, row: setupRow },
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`claimed_at`");
          expect(sql).toContain("`status` = 'claimed'");
        },
      },
      {
        query: /^update `staff_logins`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`consumed_at`"),
      },
      {
        query: /^update `users`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`role` = 'super_admin'");
          expect(sql).toContain("`status` = 'active'");
          expect(sql).toContain("`permission_version` = 2");
        },
      },
      { query: /from `devices`.*for update/ },
      {
        query: /from `users`/,
        row: { role: "super_admin", status: "active" },
      },
      { query: /^insert into `devices`/, changed: 1 },
      {
        query: /^insert into `sessions`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`totp_verified_at`"),
      },
      commit,
    ]);
    const result = await claimLogin(
      fixture.db,
      { ...claimProof, code: setupCode },
      meta,
    );
    expect(result?.kind).toBe("owner");
    expect(result?.userId).toBe(ownerId);
    expect(result?.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    fixture.done();
  });

  test("claimLogin rejects a wrong setup code and increments the setup row guesses", async () => {
    const setupRowId = "20000000-0000-4000-8000-000000000001";
    const challengeRow = await staffLoginRow({
      user_id: ownerId,
      encrypted_otp: null,
    });
    const setupRow: Row = {
      id: setupRowId,
      code: "ABCD-EFGH-JKMN-PQRS",
      claim_secret_hash: "",
      device_label: "",
      requested_name: null,
      device_platform: "",
      installation_id: null,
      device_user_agent: null,
      purpose: "owner_setup",
      claim_method: "otp",
      target_user_id: ownerId,
      target_permission_version: null,
      status: "pending",
      identifier: "+919987654321",
      granted_to: null,
      approved_by: null,
      approved_at: null,
      approved_device_id: null,
      approved_session_id: null,
      approver_permission_version: null,
      approval_method: null,
      otp_hash: await loginOtpHash(setupRowId, ownerId, "87654321"),
      otp_attempts: 0,
      otp_expires_at: iso(240_000),
      otp_sent_at: iso(-1000),
      totp_verified_at: null,
      claimed_at: null,
      expires_at: iso(240_000),
      created_at: iso(-1000),
    };
    const fixture = database([
      { query: /from `staff_logins`/, row: challengeRow },
      { query: /from `qr_logins`/ },
      begin,
      { query: /from `users`.*for update/, row: pendingOwnerUser },
      { query: /from `staff_logins`.*for update/, row: challengeRow },
      ownerSetting,
      { query: /from `qr_logins`.*owner_setup.*for update/, row: setupRow },
      {
        query: /^update `qr_logins` set `otp_attempts`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`otp_attempts` = 0"),
      },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "11111111" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("claimLogin rejects the setup path for a pending non-owner account", async () => {
    const challengeRow = await staffLoginRow({
      user_id: staffId,
      encrypted_otp: null,
    });
    const pendingStaff: Row = {
      ...staffUser,
      status: "pending",
    };
    const fixture = database([
      { query: /from `staff_logins`/, row: challengeRow },
      { query: /from `qr_logins`/ },
      begin,
      { query: /from `users`.*for update/, row: pendingStaff },
      { query: /from `staff_logins`.*for update/, row: challengeRow },
      ownerSetting,
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });
});

describe("owner-only code list", () => {
  const auth: AuthContext = {
    userId: ownerId,
    deviceId: "owner-device",
    sessionId: "owner-session",
    role: "super_admin",
    permissionVersion: 1,
  };
  function authority(): Step[] {
    return [
      begin,
      { query: /from `users`.*for update/, row: ownerUser },
      {
        query: /from `devices`.*for update/,
        row: {
          id: "owner-device",
          revoked_at: null,
          last_seen_at: iso(),
        },
      },
      {
        query: /from `sessions`.*for update/,
        row: {
          id: "owner-session",
          revoked_at: null,
          expires_at: iso(86_400_000),
          totp_verified_at: null,
        },
      },
      ownerSetting,
    ];
  }

  test("lists only staff codes; owner OTP rows never appear", async () => {
    const row = await staffLoginRow({
      name: "Operator",
      username: "operator",
      encrypted_otp: await sealLoginCode("12345678", requestId, key),
    });
    const fixture = database([
      ...authority(),
      {
        query: /from `staff_logins`/,
        row,
        inspect: (sql) => {
          // The query itself excludes super admins and null encrypted copies.
          expect(sql).toContain("inner join `users`");
          expect(sql).toContain("`staff_logins`.`encrypted_otp` is not null");
        },
      },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'staff.codes.reveal'");
          expect(sql).not.toContain("12345678");
        },
      },
      commit,
    ]);
    const page = await listLoginCodes(fixture.db, auth, key);
    expect(page.codes).toHaveLength(1);
    expect(page.codes[0]?.code).toBe("12345678");
    expect(page.codes[0]?.userId).toBe(staffId);
    fixture.done();
  });

  test("empty code list returns no codes and writes no audit events", async () => {
    const fixture = database([
      ...authority(),
      { query: /from `staff_logins`/ },
      commit,
    ]);
    const page = await listLoginCodes(fixture.db, auth, key);
    expect(page).toEqual({ codes: [], nextCursor: null });
    fixture.done();
  });

  test("staff cannot read codes even with a forged owner context", async () => {
    const fixture = database([
      begin,
      {
        query: /from `users`.*for update/,
        row: { ...staffUser, id: ownerId },
      },
      {
        query: /from `devices`.*for update/,
        row: { id: "owner-device", revoked_at: null, last_seen_at: iso() },
      },
      {
        query: /from `sessions`.*for update/,
        row: {
          id: "owner-session",
          revoked_at: null,
          expires_at: iso(86_400_000),
          totp_verified_at: null,
        },
      },
      rollback,
    ]);
    await expect(
      listLoginCodes(fixture.db, { ...auth, role: "staff" }, key),
    ).rejects.toBeInstanceOf(AuthorizationError);
    fixture.done();
  });
});
