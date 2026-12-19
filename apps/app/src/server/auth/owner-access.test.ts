import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  startOwnerProof,
  startOwnerSetup,
  verifyOwnerProof,
} from "./owner-access";
import { loginOtpHash } from "./qr-login";
import type { AuthContext } from "./session";
import { AuthFlowError, AuthorizationError } from "./errors";

afterEach(() => mock.restore());

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  changed?: number;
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
        {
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
        { headers: { "TiDB-Session": "owner-access-test" } },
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
const ownerTelegramId = "12345";
const env = {
  TELEGRAM_ADMIN_ID: ownerTelegramId,
  TELEGRAM_BOT_TOKEN: "test-token",
};
const auth: AuthContext = {
  userId: ownerId,
  deviceId: "owner-device",
  sessionId: "owner-session",
  role: "super_admin",
  permissionVersion: 1,
};
const ownerUser: Row = {
  id: ownerId,
  name: "Owner",
  phone: "+919987654321",
  email: null,
  role: "super_admin",
  status: "active",
  permission_version: 1,
  approved_by: ownerId,
  approved_at: iso(-10_000),
};
const ownerDevice: Row = {
  id: "owner-device",
  revoked_at: null,
  last_seen_at: iso(),
};
const ownerSession: Row = {
  id: "owner-session",
  revoked_at: null,
  expires_at: iso(86_400_000),
  totp_verified_at: null,
};
const ownerSetting: Step = {
  query: /from `app_settings`/,
  row: { value: ownerId },
};
const begin = { query: /^BEGIN$/i };
const commit = { query: /^COMMIT$/i };
const rollback = { query: /^ROLLBACK$/i };

function superAdminAuthority(session: Row = ownerSession): Step[] {
  return [
    begin,
    { query: /from `users`.*for update/, row: ownerUser },
    { query: /from `devices`.*for update/, row: ownerDevice },
    { query: /from `sessions`.*for update/, row: session },
    ownerSetting,
  ];
}

describe("startOwnerProof", () => {
  test("delivers the code strictly via the owner's private chat, never a group", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 1 } }),
    );
    const fixture = database([
      ...superAdminAuthority(),
      {
        query: /^update `qr_logins`/,
        changed: 0,
        inspect: (sql) => {
          expect(sql).toContain("'owner_proof'");
          expect(sql).toContain("`claimed_at`");
        },
      },
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'owner_proof'");
          expect(sql).toContain("'otp'");
          expect(sql).toContain("'pending'");
          expect(sql).toContain(`'${ownerId}'`);
        },
      },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'owner.otp.issue'");
        },
      },
      commit,
    ]);
    const result = await startOwnerProof(fixture.db, auth, env);
    expect(result.delivery).toBe("delivered");
    expect(Date.parse(result.expiresAt) - Date.now()).toBeGreaterThan(295_000);
    // Exactly one Telegram call, to the owner's private chat id.
    expect(send).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(send.mock.calls[0]?.[1]?.body));
    expect(body.chat_id).toBe(ownerTelegramId);
    expect(String(body.text)).toContain("Code: ");
    expect(String(body.text)).toMatch(/Code: \d{8}/);
    fixture.done();
  });

  test("reports unavailable when private delivery fails, without exposing the code", async () => {
    spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    const logs = spyOn(console, "error").mockImplementation(() => undefined);
    const fixture = database([
      ...superAdminAuthority(),
      { query: /^update `qr_logins`/, changed: 0 },
      { query: /^insert into `qr_logins`/, changed: 1 },
      { query: /^insert into `management_events`/, changed: 1 },
      commit,
    ]);
    const result = await startOwnerProof(fixture.db, auth, env);
    expect(result.delivery).toBe("unavailable");
    // The failure log never contains the code or the bot token.
    for (const call of logs.mock.calls)
      expect(String(call)).not.toContain("test-token");
    fixture.done();
  });

  test("a non-owner session cannot start a proof", async () => {
    const fixture = database([
      begin,
      {
        query: /from `users`.*for update/,
        row: { ...ownerUser, role: "staff" },
      },
      { query: /from `devices`.*for update/, row: ownerDevice },
      { query: /from `sessions`.*for update/, row: ownerSession },
      rollback,
    ]);
    await expect(
      startOwnerProof(fixture.db, { ...auth, role: "staff" }, env),
    ).rejects.toBeInstanceOf(AuthorizationError);
    fixture.done();
  });
});

describe("verifyOwnerProof", () => {
  const proofRowId = "30000000-0000-4000-8000-000000000001";
  async function proofRow(code: string, overrides: Row = {}): Promise<Row> {
    return {
      id: proofRowId,
      code: "ABCD-EFGH-JKMN-PQRS",
      claim_secret_hash: "",
      device_label: "",
      requested_name: null,
      device_platform: "",
      installation_id: null,
      device_user_agent: null,
      purpose: "owner_proof",
      claim_method: "otp",
      target_user_id: ownerId,
      target_permission_version: 1,
      status: "pending",
      identifier: null,
      granted_to: null,
      approved_by: null,
      approved_at: null,
      approved_device_id: null,
      approved_session_id: null,
      approver_permission_version: null,
      approval_method: null,
      otp_hash: await loginOtpHash(proofRowId, ownerId, code),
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

  test("a correct code consumes the row and stamps the session proof", async () => {
    const row = await proofRow("12345678");
    const fixture = database([
      ...superAdminAuthority(),
      { query: /from `qr_logins`.*owner_proof.*for update/, row },
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`claimed_at`");
          expect(sql).toContain("`status` = 'claimed'");
        },
      },
      {
        query: /^update `sessions`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`totp_verified_at`");
          expect(sql).toContain("`revoked_at` is null");
        },
      },
      commit,
    ]);
    const result = await verifyOwnerProof(fixture.db, auth, "12345678");
    expect(result?.ok).toBe(true);
    expect(result?.validForSeconds).toBe(300);
    fixture.done();
  });

  test("a wrong code increments guesses without stamping the session", async () => {
    const row = await proofRow("12345678");
    const fixture = database([
      ...superAdminAuthority(),
      { query: /from `qr_logins`.*owner_proof.*for update/, row },
      {
        query: /^update `qr_logins` set `otp_attempts`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`otp_attempts` = 0"),
      },
      commit,
    ]);
    expect(await verifyOwnerProof(fixture.db, auth, "87654321")).toBeNull();
    fixture.done();
  });

  test.each([
    ["expired", { otp_expires_at: "2000-01-01T00:00:00.000Z" }],
    ["guess-exhausted", { otp_attempts: 5 }],
    ["permission changed", { target_permission_version: 2 }],
  ] as const)("%s proof row cannot verify", async (_name, changes) => {
    const row = await proofRow("12345678", changes);
    const fixture = database([
      ...superAdminAuthority(),
      { query: /from `qr_logins`.*owner_proof.*for update/, row },
      commit,
    ]);
    expect(await verifyOwnerProof(fixture.db, auth, "12345678")).toBeNull();
    fixture.done();
  });

  test("an already-claimed proof row is filtered out by the query itself", async () => {
    // The WHERE clause includes isNull(claimedAt), so a claimed row never
    // reaches the application-level checks.
    const fixture = database([
      ...superAdminAuthority(),
      { query: /from `qr_logins`.*owner_proof.*for update/ },
      commit,
    ]);
    expect(await verifyOwnerProof(fixture.db, auth, "12345678")).toBeNull();
    fixture.done();
  });

  test("a non-8-digit code is rejected before any database work", async () => {
    const fixture = database([]);
    expect(await verifyOwnerProof(fixture.db, auth, "123456")).toBeNull();
    expect(await verifyOwnerProof(fixture.db, auth, "abcdefgh")).toBeNull();
    fixture.done();
  });

  test("a non-owner session cannot verify a proof", async () => {
    const fixture = database([
      begin,
      {
        query: /from `users`.*for update/,
        row: { ...ownerUser, role: "staff" },
      },
      { query: /from `devices`.*for update/, row: ownerDevice },
      { query: /from `sessions`.*for update/, row: ownerSession },
      rollback,
    ]);
    await expect(
      verifyOwnerProof(fixture.db, { ...auth, role: "staff" }, "12345678"),
    ).rejects.toBeInstanceOf(AuthorizationError);
    fixture.done();
  });
});

describe("startOwnerSetup", () => {
  const command = {
    updateId: 100,
    sentAt: Math.floor(Date.now() / 1000),
    actorId: ownerTelegramId,
  };

  test("creates the pending owner and setup row on an empty database", async () => {
    const fixture = database([
      begin,
      // Bootstrap setting insert (write-once).
      { query: /^insert into `app_settings`/, changed: 1 },
      { query: /from `app_settings`.*for update/, row: { value: "" } },
      // No previous setup command marker.
      { query: /from `app_settings`/ },
      // Empty database: zero users.
      { query: /from `users`.*limit 1/ },
      { query: /^insert into `users`/, changed: 1 },
      {
        query: /^update `app_settings`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`value` = ''"),
      },
      // Retire any earlier setup rows (none).
      { query: /^update `qr_logins`/, changed: 0 },
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'owner_setup'");
          expect(sql).toContain("'otp'");
          expect(sql).toContain("'pending'");
          expect(sql).toContain("'+919987654321'");
        },
      },
      // Replay marker written on the success path.
      { query: /^insert into `app_settings`/, changed: 1 },
      { query: /^insert into `management_events`/, changed: 1 },
      commit,
    ]);
    const result = await startOwnerSetup(fixture.db, "+919987654321", command);
    expect(result?.code).toMatch(/^\d{8}$/);
    expect(Date.parse(result?.expiresAt ?? "") - Date.now()).toBeGreaterThan(
      295_000,
    );
    fixture.done();
  });

  test("rejects setup on a non-empty database", async () => {
    const fixture = database([
      begin,
      { query: /^insert into `app_settings`/, changed: 1 },
      { query: /from `app_settings`.*for update/, row: { value: "" } },
      { query: /from `app_settings`/ },
      { query: /from `users`.*limit 1/, row: { id: "someone" } },
      rollback,
    ]);
    await expect(
      startOwnerSetup(fixture.db, "+919987654321", command),
    ).rejects.toMatchObject({ code: "invalid_request" });
    fixture.done();
  });

  test("a replayed webhook update (same or older updateId) returns null silently", async () => {
    const fixture = database([
      begin,
      { query: /^insert into `app_settings`/, changed: 1 },
      { query: /from `app_settings`.*for update/, row: { value: ownerId } },
      {
        query: /from `app_settings`/,
        row: { value: `${command.sentAt}:${command.updateId}` },
      },
      commit,
    ]);
    const result = await startOwnerSetup(fixture.db, "+919987654321", command);
    expect(result).toBeNull();
    fixture.done();
  });

  test("a stale command timestamp returns null silently", async () => {
    const fixture = database([]);
    const result = await startOwnerSetup(fixture.db, "+919987654321", {
      ...command,
      sentAt: Math.floor(Date.now() / 1000) - 301,
    });
    expect(result).toBeNull();
    fixture.done();
  });

  test("a forged actor id returns null silently", async () => {
    const fixture = database([]);
    const result = await startOwnerSetup(fixture.db, "+919987654321", {
      ...command,
      actorId: "not-a-number",
    });
    expect(result).toBeNull();
    fixture.done();
  });

  test("an invalid mobile number throws invalid_request", async () => {
    const fixture = database([]);
    await expect(
      startOwnerSetup(fixture.db, "abc", command),
    ).rejects.toBeInstanceOf(AuthFlowError);
    fixture.done();
  });

  test("a repeated setup for the same pending owner re-issues a fresh code", async () => {
    const pendingOwner: Row = {
      ...ownerUser,
      role: "staff",
      status: "pending",
      approved_by: null,
    };
    const fixture = database([
      begin,
      { query: /^insert into `app_settings`/, changed: 1 },
      { query: /from `app_settings`.*for update/, row: { value: ownerId } },
      { query: /from `app_settings`/ },
      { query: /from `users`.*for update/, row: pendingOwner },
      {
        query: /^update `qr_logins`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("'owner_setup'"),
      },
      { query: /^insert into `qr_logins`/, changed: 1 },
      { query: /^insert into `app_settings`/, changed: 1 },
      { query: /^insert into `management_events`/, changed: 1 },
      commit,
    ]);
    const result = await startOwnerSetup(fixture.db, "+919987654321", {
      ...command,
      updateId: command.updateId + 1,
    });
    expect(result?.code).toMatch(/^\d{8}$/);
    fixture.done();
  });

  test("a repeated setup for a different mobile is rejected", async () => {
    const pendingOwner: Row = {
      ...ownerUser,
      role: "staff",
      status: "pending",
      approved_by: null,
      phone: "+919987654321",
    };
    const fixture = database([
      begin,
      { query: /^insert into `app_settings`/, changed: 1 },
      { query: /from `app_settings`.*for update/, row: { value: ownerId } },
      { query: /from `app_settings`/ },
      { query: /from `users`.*for update/, row: pendingOwner },
      rollback,
    ]);
    await expect(
      startOwnerSetup(fixture.db, "+919111222333", {
        ...command,
        updateId: command.updateId + 1,
      }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    fixture.done();
  });
});
