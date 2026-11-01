import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  approveQrLogin,
  claimQrLogin,
  loginOtpHash,
  normalizeQrCode,
} from "./qr-login";
import type { AuthContext, DeviceMeta } from "./session";

type Row = Record<string, string | number | null>;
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
function claimReads(
  options: {
    locked?: Row;
    device?: Row;
    session?: Row;
    existing?: boolean;
  } = {},
): Step[] {
  return [
    initial(),
    begin,
    ...actors(),
    ownerSetting,
    {
      query: /^select `id` from `devices`.*`installation_id`.*limit/,
      row: options.existing === false ? undefined : { id: staffDevice.id },
    },
    ...(options.existing === false
      ? []
      : [
          {
            query: /^select .* from `devices`.*'a-staff-device'.*for update$/,
            row: options.device ?? staffDevice,
          },
        ]),
    {
      query: /^select .* from `devices`.*'z-owner-device'.*for update$/,
      row: ownerDevice,
    },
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
function approveReads(
  row: Row = { ...grant, status: "pending", approved_at: null },
): Step[] {
  return [
    begin,
    ...actors(),
    { query: /^select .* from `devices`.*for update$/, row: ownerDevice },
    { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
    ownerSetting,
    { query: /^select .* from `qr_logins`.*for update$/, row },
  ];
}

describe("QR approval and transactional device claims", () => {
  test("normalized codes accept separators and reject injected punctuation without SQL", async () => {
    expect(normalizeQrCode("abcd efgh jkmn pqrs")).toBe(code);
    expect(normalizeQrCode("ABCD<script>EFGH-JKMN-PQRS")).toBe("");
    const f = database([]);
    expect(await claimQrLogin(f.db, "bad", hash, meta)).toEqual({
      status: "not_found",
    });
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
  test("the selected staff identity owns the new session; both devices lock before session/challenge", async () => {
    const f = database([
      ...claimReads(),
      { query: /^update `qr_logins` set `claimed_at`/, changed: 1 },
      {
        query: /^insert into `sessions`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("'a-staff-device'");
          expect(query).not.toContain("'z-owner-device'");
        },
      },
      commit,
    ]);
    const result = await claimQrLogin(
      f.db,
      "abcdefghijkl".replace("ijkl", "jkmnpqrs"),
      hash,
      meta,
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") throw new Error("missing_session");
    expect(result.userId).toBe("staff-user");
    expect(result.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(f.queries.join("\n")).not.toContain(result.session.token);
    expect(
      f.queries.filter(
        (query) => query.startsWith("select") && query.includes("`devices`"),
      ).length,
    ).toBe(3);
    f.done();
  });
  test("a missing target device is created from immutable request metadata after successful claim", async () => {
    const f = database([
      ...claimReads({ existing: false }),
      { query: /^update `qr_logins` set `claimed_at`/, changed: 1 },
      {
        query: /^insert into `devices`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("'staff-user'");
          expect(query).toContain("'Staff phone'");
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
      { query: /^update `qr_logins` set `claimed_at`/, changed: 1 },
      { query: /^insert into `sessions`/, fail: true },
      rollback,
    ]);
    await expect(claimQrLogin(f.db, code, hash, meta)).rejects.toThrow();
    f.done();
  });
  test.each([
    {
      name: "staff changed between eligible roles",
      target: { ...staff, role: "admin", permission_version: 6 },
      actor: owner,
    },
    {
      name: "staff disabled",
      target: { ...staff, status: "disabled" },
      actor: owner,
    },
    {
      name: "approver permission changed",
      target: staff,
      actor: { ...owner, permission_version: 4 },
    },
    {
      name: "approver role reduced",
      target: staff,
      actor: { ...owner, role: "admin" },
    },
  ])("unused approval fails after $name", async ({ actor, target }) => {
    const f = database([
      initial(),
      begin,
      ...actors(actor, target),
      ownerSetting,
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
  test("revoked approving session fails before challenge mutation", async () => {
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
  test("revoking the target device after approval prevents its reuse", async () => {
    const f = database([
      ...claimReads({ device: { ...staffDevice, revoked_at: iso() } }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "pending",
    });
    f.done();
  });
  test("expiry is rechecked under the challenge lock", async () => {
    const f = database([
      ...claimReads({ locked: { ...grant, expires_at: iso(-1) } }),
      commit,
    ]);
    expect(await claimQrLogin(f.db, code, hash, meta)).toEqual({
      status: "expired",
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
  test("explicit target approval never copies the owner's identity and stores its permission version", async () => {
    const f = database([
      ...approveReads(),
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (query) => {
          expect(query).toContain("`target_permission_version` = 5");
          expect(query).toContain("`granted_to` = 'staff-user'");
        },
      },
      commit,
    ]);
    expect(
      await approveQrLogin(
        f.db,
        { id: "qr-request", suffix: "pqrs" },
        auth,
        "staff-user",
      ),
    ).toMatchObject({ kind: "ok", grantedTo: "staff-user" });
    f.done();
  });
  test("a later-added Admin cannot authorize a new device", async () => {
    const f = database([
      begin,
      ...actors({ ...owner, role: "admin" }),
      { query: /^select .* from `devices`.*for update$/, row: ownerDevice },
      { query: /^select .* from `sessions`.*for update$/, row: ownerSession },
      rollback,
    ]);
    expect(
      await approveQrLogin(
        f.db,
        { id: "qr-request", suffix: "PQRS" },
        { ...auth, role: "admin" },
        "staff-user",
      ),
    ).toEqual({ kind: "unknown_target" });
    f.done();
  });
  test("a named request cannot be redirected to another phone or upgraded to owner", async () => {
    const changes: Row[] = [
      { identifier: "+919999999999" },
      { purpose: "owner", totp_verified_at: iso() },
    ];
    for (const changed of changes) {
      const f = database([
        ...approveReads({ ...grant, status: "pending", ...changed }),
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
      otp_hash: await loginOtpHash("qr-request", "staff-user", "123456"),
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
  test("a valid OTP still needs a live approved device claim and one atomic session insert", async () => {
    const locked = {
      ...grant,
      claim_method: "otp",
      otp_hash: await loginOtpHash("qr-request", "staff-user", "123456"),
      otp_expires_at: iso(60_000),
    };
    const f = database([
      ...claimReads({ locked }),
      { query: /^update `qr_logins` set `claimed_at`/, changed: 1 },
      { query: /^insert into `sessions`/, changed: 1 },
      commit,
    ]);
    expect((await claimQrLogin(f.db, code, hash, meta, "123456")).status).toBe(
      "ok",
    );
    f.done();
  });
});
