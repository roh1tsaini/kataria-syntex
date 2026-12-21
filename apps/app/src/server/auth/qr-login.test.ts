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
import { sha256Hex } from "../lib/token";

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row;
  rows?: Row[];
  changed?: number;
  inspect?: (query: string) => void;
};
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
      return Response.json(
        {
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
        { headers: { "TiDB-Session": "qr-test-session" } },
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
const userId = "00000000-0000-4000-8000-000000000001";
const requestId = "00000000-0000-4000-8000-000000000010";
const approverDeviceId = "00000000-0000-4000-8000-000000000011";
const approverSessionId = "00000000-0000-4000-8000-000000000012";
const auth: AuthContext = {
  userId,
  deviceId: approverDeviceId,
  sessionId: approverSessionId,
  authVersion: 3,
};
const meta = {
  label: "Office browser",
  platform: "web",
  installationId: "waiting-installation-1234",
} satisfies DeviceMeta;
const claimSecret = "B".repeat(43);
const code = "ABCD-EFGH-JKMN-PQRS";

const actor: Row = {
  id: userId,
  name: "Owner",
  phone: "+919987654321",
  email: null,
  status: "active",
  auth_version: 3,
  created_at: iso(-10000),
};

function qrRow(overrides: Row = {}): Row {
  return {
    id: requestId,
    code,
    claim_secret_hash: "c".repeat(64),
    device_label: "Office browser",
    device_platform: "web",
    installation_id: meta.installationId,
    device_user_agent: null,
    status: "pending",
    approved_by: null,
    approved_at: null,
    approved_device_id: null,
    approved_session_id: null,
    approver_auth_version: null,
    claimed_at: null,
    expires_at: iso(240_000),
    created_at: iso(-1000),
    ...overrides,
  };
}

describe("self-only QR requests", () => {
  test("creates a pending unbound request with a 16-character code", async () => {
    const fixture = database([
      {
        query: /^insert into `qr_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain(meta.installationId);
          expect(sql).not.toContain("granted_to");
          expect(sql).not.toContain("purpose");
        },
      },
    ]);
    const result = await createQrLogin(
      fixture.db,
      await sha256Hex(claimSecret),
      meta,
    );
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(normalizeQrCode(result.code)).toBe(result.code);
    expect(
      Date.parse(result.expiresAt.toISOString()) - Date.now(),
    ).toBeGreaterThan(595_000);
    fixture.done();
  });

  test("info returns the new QrLoginInfo shape with the approver account name", async () => {
    const fixture = database([
      { query: /from `qr_logins`.*limit 1$/, row: qrRow() },
    ]);
    expect(await qrLoginInfo(fixture.db, { id: requestId }, "Owner")).toEqual({
      id: requestId,
      status: "pending",
      deviceLabel: "Office browser",
      platform: "web",
      expiresAt: iso(240_000),
      accountName: "Owner",
    });
    fixture.done();
  });

  test("info reports expired and not_found cleanly", async () => {
    const expired = database([
      {
        query: /from `qr_logins`.*limit 1$/,
        row: qrRow({ expires_at: iso(-1000) }),
      },
    ]);
    expect(
      await qrLoginInfo(expired.db, { id: requestId }, "Owner"),
    ).toMatchObject({
      id: requestId,
      status: "expired",
      accountName: "Owner",
    });
    expired.done();
    const missing = database([{ query: /from `qr_logins`.*limit 1$/ }]);
    expect(await qrLoginInfo(missing.db, { code }, "Owner")).toEqual({
      id: null,
      status: "not_found",
      deviceLabel: null,
      platform: null,
      expiresAt: null,
      accountName: null,
    });
    missing.done();
  });

  test("approval rejects a wrong suffix before locking rows", async () => {
    const fixture = database([
      { query: /^BEGIN$/i },
      { query: /from `qr_logins`.*limit 1$/, row: qrRow() },
      { query: /^COMMIT$/i },
    ]);
    expect(
      await approveQrLogin(fixture.db, { id: requestId, suffix: "XXXX" }, auth),
    ).toEqual({ kind: "code_mismatch" });
    fixture.done();
  });

  test("approval grants the approver's own account and records approverAuthVersion", async () => {
    const fixture = database([
      { query: /^BEGIN$/i },
      { query: /from `qr_logins`.*limit 1$/, row: qrRow() },
      { query: /from `users`.*for update$/, row: actor },
      {
        query: /from `devices`.*for update$/,
        row: {
          id: approverDeviceId,
          user_id: userId,
          revoked_at: null,
          last_seen_at: iso(),
        },
      },
      {
        query: /from `sessions`.*for update$/,
        row: {
          id: approverSessionId,
          expires_at: null,
          revoked_at: null,
        },
      },
      { query: /from `qr_logins`.*for update$/, row: qrRow() },
      {
        query: /^update `qr_logins` set/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`status` = 'approved'");
          expect(sql).toContain("`approver_auth_version` = 3");
          expect(sql).toContain(`'${userId}'`);
        },
      },
      { query: /^COMMIT$/i },
    ]);
    expect(
      await approveQrLogin(fixture.db, { id: requestId, suffix: "PQRS" }, auth),
    ).toEqual({
      kind: "ok",
      grantedTo: userId,
      grantedName: "Owner",
      grantedSelf: true,
    });
    fixture.done();
  });
});

describe("QR claim", () => {
  test("a wrong claim secret cannot mutate the request", async () => {
    const fixture = database([
      {
        query: /from `qr_logins`.*limit 1$/,
        row: qrRow({
          status: "approved",
          approved_by: userId,
          approved_at: iso(-1000),
          approved_device_id: approverDeviceId,
          approved_session_id: approverSessionId,
          approver_auth_version: 3,
        }),
      },
    ]);
    expect(
      await claimQrLogin(fixture.db, code, await sha256Hex("wrong"), meta),
    ).toEqual({ status: "pending", reason: "invalid_proof" });
    fixture.done();
  });

  test("an approval from an older authVersion is refused", async () => {
    const fixture = database([
      {
        query: /from `qr_logins`.*limit 1$/,
        row: qrRow({
          claim_secret_hash: await sha256Hex(claimSecret),
          status: "approved",
          approved_by: userId,
          approved_at: iso(-1000),
          approved_device_id: approverDeviceId,
          approved_session_id: approverSessionId,
          approver_auth_version: 2,
        }),
      },
      { query: /^BEGIN$/i },
      { query: /from `users`.*for update$/, row: actor },
      { query: /^COMMIT$/i },
    ]);
    expect(
      await claimQrLogin(fixture.db, code, await sha256Hex(claimSecret), meta),
    ).toEqual({ status: "pending" });
    fixture.done();
  });

  test("an approved request creates a persistent session for the approver", async () => {
    const approved = qrRow({
      claim_secret_hash: await sha256Hex(claimSecret),
      status: "approved",
      approved_by: userId,
      approved_at: iso(-1000),
      approved_device_id: approverDeviceId,
      approved_session_id: approverSessionId,
      approver_auth_version: 3,
    });
    const fixture = database([
      { query: /from `qr_logins`.*limit 1$/, row: approved },
      { query: /^BEGIN$/i },
      { query: /from `users`.*for update$/, row: actor },
      { query: /^select `id` from `devices`.*limit 1$/ },
      {
        query: /from `devices`.*for update$/,
        row: {
          id: approverDeviceId,
          user_id: userId,
          installation_id: null,
          label: "Approver phone",
          platform: "web",
          user_agent: null,
          created_at: iso(-10000),
          last_seen_at: iso(),
          revoked_at: null,
        },
      },
      {
        query: /from `sessions`.*for update$/,
        row: {
          id: approverSessionId,
          expires_at: null,
          revoked_at: null,
        },
      },
      { query: /from `qr_logins`.*for update$/, row: approved },
      { query: /^update `qr_logins` set `claimed_at`/, changed: 1 },
      {
        query: /^select `status` from `users`.*limit 1$/,
        row: { status: "active" },
      },
      { query: /^insert into `devices`/, changed: 1 },
      {
        query: /^insert into `sessions`/,
        changed: 1,
        inspect: (sql) => expect(sql).not.toContain("totp_verified_at"),
      },
      { query: /^COMMIT$/i },
    ]);
    const result = await claimQrLogin(
      fixture.db,
      code,
      await sha256Hex(claimSecret),
      meta,
    );
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.userId).toBe(userId);
      expect(result.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    fixture.done();
  });
});
