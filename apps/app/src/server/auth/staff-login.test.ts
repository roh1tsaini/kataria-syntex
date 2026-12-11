import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import {
  activeStaffCodes,
  claimStaffLogin,
  startStaffLogin,
} from "./staff-login";
import { sealStaffCode } from "./staff-login-crypto";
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
          headers: { "TiDB-Session": "staff-test" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(index).toBe(steps.length),
  };
}
const proof = {
  requestId: "10000000-0000-4000-8000-000000000001",
  claimSecret: "A".repeat(43),
};
const meta = {
  installationId: "installation-12345678",
  platform: "web",
  label: "Office browser",
};
const user: Row = {
  id: "staff",
  name: "Operator",
  role: "staff",
  status: "active",
  permission_version: 1,
  approved_by: "owner",
};
const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const begin = { query: /^BEGIN$/i };
const commit = { query: /^COMMIT$/i };

async function requestRow(overrides: Row = {}): Promise<Row> {
  return {
    id: proof.requestId,
    user_id: "staff",
    permission_version: 1,
    claim_secret_hash: await sha256Hex(proof.claimSecret),
    identifier_hash: await sha256Hex("phone:+919876543210"),
    installation_id: meta.installationId,
    device_label: meta.label,
    otp_hash: await sha256Hex(
      JSON.stringify([
        "staff-login",
        proof.requestId,
        proof.claimSecret,
        "12345678",
      ]),
    ),
    encrypted_otp: "sealed",
    attempts: 0,
    consumed_at: null,
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 240000).toISOString(),
    ...overrides,
  };
}
describe("automatic staff sign-in challenges", () => {
  test("active staff gets an automatic code; no device approval lookup", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: "staff" } },
      { query: /from `app_settings`/, row: { value: "owner" } },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `staff_logins`.*budget_key.*limit.*for update/ },
      { query: /^insert into `staff_logins`/, changed: 1 },
      commit,
    ]);
    const result = await startStaffLogin(
      fixture.db,
      { ...proof, identifier: "9876543210" },
      meta,
      key,
    );
    expect(result.notification?.otp).toMatch(/^\d{8}$/);
    expect(Date.parse(result.expiresAt) - Date.now()).toBeGreaterThan(295000);
    fixture.done();
  });
  test("same request reuses expiry without new insert or notification", async () => {
    const row = await requestRow();
    const fixture = database([
      { query: /from `users`/, row: { id: "staff" } },
      { query: /from `app_settings`/, row: { value: "owner" } },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/, row },
      commit,
    ]);
    const result = await startStaffLogin(
      fixture.db,
      { ...proof, identifier: "9876543210" },
      meta,
      key,
    );
    expect(result.expiresAt).toBe(String(row.expires_at));
    expect(result.notification).toBeNull();
    fixture.done();
  });
  test("a live start for an unknown identifier is reused without revealing eligibility", async () => {
    // An ineligible row reaches the same reuse branch, so the answer stays indistinguishable.
    const row = await requestRow({
      user_id: null,
      permission_version: null,
      encrypted_otp: null,
    });
    const fixture = database([
      { query: /from `users`/ },
      { query: /from `app_settings`/, row: { value: "owner" } },
      begin,
      { query: /from `users`.*for update/ },
      { query: /from `staff_logins`.*for update/, row },
      commit,
    ]);
    const result = await startStaffLogin(
      fixture.db,
      { ...proof, identifier: "9876543210" },
      meta,
      key,
    );
    expect(result.requestId).toBe(proof.requestId);
    expect(result.expiresAt).toBe(String(row.expires_at));
    expect(result.notification).toBeNull();
    fixture.done();
  });
  test.each([
    ["consumed", { consumed_at: new Date().toISOString() }],
    ["expired", { expires_at: "2000-01-01T00:00:00.000Z" }],
    ["guess-exhausted", { attempts: 5 }],
  ] as const)(
    "repeating the start of a %s request is rejected instead of reported as issued",
    async (_name, changes) => {
      const row = await requestRow(changes);
      const fixture = database([
        { query: /from `users`/, row: { id: "staff" } },
        { query: /from `app_settings`/, row: { value: "owner" } },
        begin,
        { query: /from `users`.*for update/, row: user },
        { query: /from `staff_logins`.*for update/, row },
        { query: /^ROLLBACK$/i },
      ]);
      await expect(
        startStaffLogin(
          fixture.db,
          { ...proof, identifier: "9876543210" },
          meta,
          key,
        ),
      ).rejects.toMatchObject({ code: "invalid_code", status: 400 });
      fixture.done();
    },
  );
  test("a lost request-id race reports the generic failure instead of an unhandled error", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: "staff" } },
      { query: /from `app_settings`/, row: { value: "owner" } },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `staff_logins`.*budget_key.*limit.*for update/ },
      {
        query: /^insert into `staff_logins`/,
        error: { code: "1062", message: "Duplicate entry" },
      },
      { query: /^ROLLBACK$/i },
    ]);
    const failure = await startStaffLogin(
      fixture.db,
      { ...proof, identifier: "9876543210" },
      meta,
      key,
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AuthFlowError);
    expect(failure).toMatchObject({ code: "invalid_code", status: 400 });
    fixture.done();
  });
  test("does not issue a usable code if the identifier changed before the lock", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: "staff" } },
      { query: /from `app_settings`/, row: { value: "owner" } },
      begin,
      {
        query: /from `users`.*for update/,
        inspect: (sql) => expect(sql).toContain("`phone` = '+919876543210'"),
      },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `staff_logins`.*budget_key.*limit.*for update/ },
      { query: /^insert into `staff_logins`/, changed: 1 },
      commit,
    ]);
    const result = await startStaffLogin(
      fixture.db,
      { ...proof, identifier: "9876543210" },
      meta,
      key,
    );
    expect(result.notification).toBeNull();
    fixture.done();
  });
  test("the current per-account budget blocks a sixth request", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: "staff" } },
      { query: /from `app_settings`/, row: { value: "owner" } },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/ },
      {
        query: /from `staff_logins`.*budget_key.*limit.*for update/,
        rows: Array.from({ length: 5 }, (_, index) => ({
          id: `prior-${index}`,
        })),
      },
      { query: /^ROLLBACK$/i },
    ]);
    await expect(
      startStaffLogin(
        fixture.db,
        { ...proof, identifier: "9876543210" },
        meta,
        key,
      ),
    ).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    fixture.done();
  });
  test("unknown identifier gets the same response shape without usable code", async () => {
    const fixture = database([
      { query: /from `users`/ },
      { query: /from `app_settings`/, row: { value: "owner" } },
      begin,
      {
        query: /from `users`.*for update/,
        row: { ...user, id: "owner", role: "super_admin" },
      },
      { query: /from `staff_logins`.*for update/ },
      { query: /from `staff_logins`.*limit/ },
      { query: /^insert into `staff_logins`/, changed: 1 },
      commit,
    ]);
    const result = await startStaffLogin(
      fixture.db,
      { ...proof, identifier: "9999999999" },
      meta,
      key,
    );
    expect(result.requestId).toBe(proof.requestId);
    expect(result.notification).toBeNull();
    fixture.done();
  });
  test.each([
    ["expired", { expires_at: "2000-01-01T00:00:00.000Z" }],
    ["consumed", { consumed_at: new Date().toISOString() }],
    ["guess budget exhausted", { attempts: 5 }],
    ["permissions changed", { permission_version: 2 }],
  ] as const)("%s challenge cannot mint a session", async (_name, changes) => {
    const row = await requestRow(changes);
    const fixture = database([
      { query: /from `staff_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/, row },
      commit,
    ]);
    expect(
      await claimStaffLogin(fixture.db, { ...proof, otp: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });
  test("wrong code spends one attempt under compare-and-set without creating a session", async () => {
    const row = await requestRow();
    const fixture = database([
      { query: /from `staff_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: user },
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
      await claimStaffLogin(fixture.db, { ...proof, otp: "87654321" }, meta),
    ).toBeNull();
    fixture.done();
  });
  test("one successful claim consumes the code before issuing a persistent session", async () => {
    const row = await requestRow();
    const fixture = database([
      { query: /from `staff_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/, row },
      {
        query: /^update `staff_logins`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`consumed_at`");
          expect(sql).toContain("`encrypted_otp` = null");
          expect(sql).toContain("is null");
        },
      },
      { query: /from `devices`/ },
      { query: /from `users`/, row: user },
      { query: /^insert into `devices`/, changed: 1 },
      {
        query: /^insert into `sessions`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("null"),
      },
      commit,
    ]);
    const result = await claimStaffLogin(
      fixture.db,
      { ...proof, otp: "12345678" },
      meta,
    );
    expect(result?.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result?.newDevice).toBe(true);
    fixture.done();
  });
  test("a lost conditional claim cannot issue a second session", async () => {
    const row = await requestRow();
    const fixture = database([
      { query: /from `staff_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/, row },
      { query: /^update `staff_logins`/, changed: 0 },
      commit,
    ]);
    expect(
      await claimStaffLogin(fixture.db, { ...proof, otp: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });
  test("a duplicate device insert race reports the generic failure instead of an unhandled error", async () => {
    const row = await requestRow();
    const fixture = database([
      { query: /from `staff_logins`/, row },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/, row },
      { query: /^update `staff_logins`/, changed: 1 },
      {
        query: /from `devices`.*for update/,
        inspect: (sql) => expect(sql).toContain("for update"),
      },
      { query: /from `users`/, row: user },
      {
        query: /^insert into `devices`/,
        error: { code: "1062", message: "Duplicate entry" },
      },
      commit,
    ]);
    expect(
      await claimStaffLogin(fixture.db, { ...proof, otp: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });
  test("account request budget cannot be bypassed by another identifier or IP", async () => {
    const fixture = database([
      { query: /from `users`/, row: { id: "staff" } },
      { query: /from `app_settings`/, row: { value: "owner" } },
      begin,
      { query: /from `users`.*for update/, row: user },
      { query: /from `staff_logins`.*for update/ },
      {
        query: /from `staff_logins`.*limit/,
        rows: Array.from({ length: 5 }, (_, i) => ({ id: String(i) })),
      },
      { query: /^ROLLBACK$/i },
    ]);
    await expect(
      startStaffLogin(
        fixture.db,
        { ...proof, identifier: "operator" },
        meta,
        key,
      ),
    ).rejects.toMatchObject({ code: "rate_limited", status: 429 });
    fixture.done();
  });
});

describe("protected active code view", () => {
  const auth: AuthContext = {
    userId: "owner",
    deviceId: "owner-device",
    sessionId: "owner-session",
    role: "super_admin",
    permissionVersion: 1,
  };
  function authority(role: "super_admin" | "staff" = "super_admin"): Step[] {
    return [
      begin,
      {
        query: /from `users`.*for update/,
        row: { ...user, id: "owner", role },
      },
      {
        query: /from `devices`.*for update/,
        row: {
          id: "owner-device",
          revoked_at: null,
          last_seen_at: new Date().toISOString(),
        },
      },
      {
        query: /from `sessions`.*for update/,
        row: {
          id: "owner-session",
          revoked_at: null,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          totp_verified_at: null,
        },
      },
      ...(role === "super_admin"
        ? [{ query: /from `app_settings`/, row: { value: "owner" } }]
        : []),
    ];
  }
  test("bounded pages expose every active request instead of silently truncating the owner view", async () => {
    const rows = await Promise.all(
      Array.from({ length: 51 }, async (_, index): Promise<Row> => {
        const id = `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
        return {
          ...(await requestRow()),
          id,
          name: "Operator",
          username: "operator",
          encrypted_otp: await sealStaffCode("12345678", id, key),
        };
      }),
    );
    const first = database([
      ...authority(),
      {
        query: /from `staff_logins`/,
        rows,
        inspect: (sql) => {
          expect(sql).toContain("limit 51");
          expect(sql).toContain(
            "`users`.`permission_version` = `staff_logins`.`permission_version`",
          );
          expect(sql).toContain("`staff_logins`.`encrypted_otp` is not null");
          expect(sql).toContain("`users`.`status` = 'active'");
        },
      },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'staff.codes.reveal'");
          expect(sql).toContain("'session'");
          expect(sql).toContain("'owner'");
          expect(sql).toContain("'staff'");
          expect(sql).not.toContain("12345678");
        },
      },
      commit,
    ]);
    const page = await activeStaffCodes(first.db, auth, key);
    expect(page.codes).toHaveLength(50);
    expect(page.nextCursor).toBe(String(rows[49]?.id));
    first.done();
    const final = database([
      ...authority(),
      {
        query: /from `staff_logins`/,
        rows: rows.slice(50),
        inspect: (sql) =>
          expect(sql).toContain(
            `\`staff_logins\`.\`id\` > '${page.nextCursor}'`,
          ),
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
    const lastPage = await activeStaffCodes(
      final.db,
      auth,
      key,
      page.nextCursor ?? undefined,
    );
    expect(lastPage.codes).toHaveLength(1);
    expect(lastPage.codes[0]?.code).toBe("12345678");
    expect(lastPage.nextCursor).toBeNull();
    final.done();
  });
  test("empty active code polls do not flood management events", async () => {
    const empty = database([
      ...authority(),
      { query: /from `staff_logins`/ },
      commit,
    ]);
    expect(await activeStaffCodes(empty.db, auth, key)).toEqual({
      codes: [],
      nextCursor: null,
    });
    empty.done();
  });
  test("staff cannot read codes even if an old context claims owner authority", async () => {
    const fixture = database([...authority("staff"), { query: /^ROLLBACK$/i }]);
    await expect(
      activeStaffCodes(fixture.db, auth, key),
    ).rejects.toBeInstanceOf(AuthorizationError);
    fixture.done();
  });
});
