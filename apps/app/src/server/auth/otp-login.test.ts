import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { claimLogin, listLoginCodes, startLogin } from "./otp-login";
import { ownerSetupBudgetKey, ownerSetupCodeHash } from "./owner-setup";
import type { TelegramManagementActor } from "./management";
import {
  createTelegramActor,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";
import { sha256Hex } from "../lib/token";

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
      const rows = step.rows ?? (step.row ? [step.row] : []);
      return Response.json(
        {
          rows: rows.map((row) =>
            fields.map((name) =>
              row[name] == null ? null : String(row[name]),
            ),
          ),
          types: fields.map((name) => ({
            name,
            type: typeof rows[0]?.[name] === "number" ? "INT" : "VARCHAR",
          })),
          rowsAffected: step.changed ?? 0,
        },
        { headers: { "TiDB-Session": "otp-login-test" } },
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
const userId = "00000000-0000-4000-8000-000000000002";
const requestId = "10000000-0000-4000-8000-000000000001";
const claimSecret = "A".repeat(43);
const meta = {
  installationId: "installation-12345678",
  platform: "web",
  label: "Office browser",
};
const claimProof = { requestId, claimSecret, ticket: "test-ticket" };
const begin: Step = { query: /^BEGIN$/i };
const commit: Step = { query: /^COMMIT$/i };
const ownerSetting: Step = {
  query: /from `app_settings`/,
  row: { value: ownerId },
};

const ownerUser: Row = {
  id: ownerId,
  name: "Owner",
  phone: "+919987654321",
  email: null,
  status: "active",
  auth_version: 1,
  created_at: iso(-10000),
};
const user: Row = {
  id: userId,
  name: "Ravi",
  phone: "+919876543210",
  email: null,
  status: "active",
  auth_version: 2,
  created_at: iso(-10000),
};

function loginCodeHash(otp: string): Promise<string> {
  return sha256Hex(JSON.stringify(["login-code", requestId, claimSecret, otp]));
}

async function loginCodeRow(
  overrides: Row = {},
  otp = "12345678",
): Promise<Row> {
  return {
    id: requestId,
    user_id: userId,
    auth_version: 2,
    identifier_hash: "a".repeat(64),
    budget_key: "b".repeat(64),
    claim_secret_hash: await sha256Hex(claimSecret),
    installation_id: meta.installationId,
    device_label: meta.label,
    otp_hash: await loginCodeHash(otp),
    attempts: 0,
    created_at: iso(-1000),
    expires_at: iso(240_000),
    consumed_at: null,
    ...overrides,
  };
}

describe("unified OTP start", () => {
  test("active user gets an 8-digit code with a user delivery notification", async () => {
    const fixture = database([
      { query: /from `users`.*limit 1$/, row: { id: userId } },
      ownerSetting,
      begin,
      { query: /from `users`.*for update$/, row: user },
      { query: /from `login_codes`.*for update$/ },
      { query: /from `login_codes`.*budget_key.*for update$/ },
      {
        query: /^insert into `login_codes`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain(userId);
          expect(sql).toContain("`otp_hash`");
        },
      },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { requestId, claimSecret, identifier: "9876543210" },
      meta,
    );
    expect(result.requestId).toBe(requestId);
    expect(result.notification?.kind).toBe("user");
    if (result.notification?.kind === "user") {
      expect(result.notification.otp).toMatch(/^\d{8}$/);
      expect(result.notification.name).toBe("Ravi");
      expect(result.notification.deviceLabel).toBe("Office browser");
    }
    expect(Date.parse(result.expiresAt) - Date.now()).toBeGreaterThan(295_000);
    fixture.done();
  });

  test("configured owner gets an owner delivery and an audit event", async () => {
    const fixture = database([
      { query: /from `users`.*limit 1$/, row: { id: ownerId } },
      ownerSetting,
      begin,
      { query: /from `users`.*for update$/, row: ownerUser },
      { query: /from `login_codes`.*for update$/ },
      { query: /from `login_codes`.*budget_key.*for update$/ },
      {
        query: /^insert into `login_codes`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain(ownerId);
          expect(sql).toContain("`otp_hash`");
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
      { requestId, claimSecret, identifier: "+919987654321" },
      meta,
    );
    expect(result.notification?.kind).toBe("owner");
    if (result.notification?.kind === "owner") {
      expect(result.notification.otp).toMatch(/^\d{8}$/);
    }
    fixture.done();
  });

  test("unknown identifier gets the identical generic shape with notification null", async () => {
    const fixture = database([
      { query: /from `users`.*limit 1$/ },
      ownerSetting,
      begin,
      { query: /from `users`.*for update$/ },
      { query: /from `login_codes`.*for update$/ },
      { query: /from `login_codes`.*budget_key.*for update$/ },
      {
        query: /^insert into `login_codes`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("insert into `login_codes`");
          expect(sql).toContain("null");
        },
      },
      commit,
    ]);
    const result = await startLogin(
      fixture.db,
      { requestId, claimSecret, identifier: "unknown@example.com" },
      meta,
    );
    expect(result).toEqual({
      requestId,
      expiresAt: expect.any(String),
      notification: null,
    });
    fixture.done();
  });
});

describe("OTP claim", () => {
  test("a wrong code increments attempts and returns null", async () => {
    const row = await loginCodeRow();
    const fixture = database([
      { query: /from `login_codes`.*limit 1$/, row },
      begin,
      { query: /from `users`.*for update$/, row: user },
      { query: /from `login_codes`.*for update$/, row },
      {
        query: /^update `login_codes` set `attempts`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`attempts` = 0"),
      },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "11111111" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("the right code consumes the challenge and creates a persistent session", async () => {
    const row = await loginCodeRow();
    const fixture = database([
      { query: /from `login_codes`.*limit 1$/, row },
      begin,
      { query: /from `users`.*for update$/, row: user },
      { query: /from `login_codes`.*for update$/, row },
      {
        query: /^update `login_codes` set/,
        changed: 1,
      },
      { query: /from `devices`.*for update$/ },
      {
        query: /^select `status` from `users`.*limit 1$/,
        row: { status: "active" },
      },
      { query: /^insert into `devices`/, changed: 1 },
      {
        query: /^insert into `sessions`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("insert into `sessions`");
          expect(sql).not.toContain("totp_verified_at");
        },
      },
      commit,
    ]);
    const result = await claimLogin(
      fixture.db,
      { ...claimProof, code: "12345678" },
      meta,
    );
    expect(result?.userId).toBe(userId);
    expect(result?.name).toBe("Ravi");
    expect(result?.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    fixture.done();
  });

  test("refuses a pending code after the account authVersion advances", async () => {
    const stale = await loginCodeRow({ auth_version: 1 });
    const fixture = database([
      { query: /from `login_codes`.*limit 1$/, row: stale },
      begin,
      { query: /from `users`.*for update$/, row: user },
      { query: /from `login_codes`.*for update$/, row: stale },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "12345678" }, meta),
    ).toBeNull();
    fixture.done();
  });
});

describe("first-owner setup claim", () => {
  const setupId = "20000000-0000-4000-8000-000000000001";
  const pendingOwner: Row = {
    id: ownerId,
    name: "Owner",
    phone: "+919987654321",
    email: null,
    status: "pending",
    auth_version: 1,
    created_at: iso(-10000),
  };
  async function setupRow(otp = "87654321"): Promise<Row> {
    return {
      id: setupId,
      user_id: ownerId,
      auth_version: 1,
      identifier_hash: "d".repeat(64),
      budget_key: ownerSetupBudgetKey(ownerId),
      claim_secret_hash: "",
      installation_id: "",
      device_label: "",
      otp_hash: await ownerSetupCodeHash(setupId, ownerId, otp),
      attempts: 0,
      created_at: iso(-1000),
      expires_at: iso(240_000),
      consumed_at: null,
    };
  }

  test("a wrong setup code counts against the setup row", async () => {
    const challenge = await loginCodeRow({
      user_id: ownerId,
      auth_version: 1,
    });
    const fixture = database([
      { query: /from `login_codes`.*limit 1$/, row: challenge },
      begin,
      { query: /from `users`.*for update$/, row: pendingOwner },
      { query: /from `login_codes`.*for update$/, row: challenge },
      ownerSetting,
      {
        query: /from `login_codes`.*budget_key.*for update$/,
        row: await setupRow(),
      },
      {
        query: /^update `login_codes` set `attempts`/,
        changed: 1,
        inspect: (sql) => expect(sql).toContain("`attempts` = 0"),
      },
      commit,
    ]);
    expect(
      await claimLogin(fixture.db, { ...claimProof, code: "11111111" }, meta),
    ).toBeNull();
    fixture.done();
  });

  test("the setup code activates the owner and creates a persistent session", async () => {
    const challenge = await loginCodeRow({
      user_id: ownerId,
      auth_version: 1,
    });
    const fixture = database([
      { query: /from `login_codes`.*limit 1$/, row: challenge },
      begin,
      { query: /from `users`.*for update$/, row: pendingOwner },
      { query: /from `login_codes`.*for update$/, row: challenge },
      ownerSetting,
      {
        query: /from `login_codes`.*budget_key.*for update$/,
        row: await setupRow(),
      },
      { query: /^update `login_codes` set/, changed: 1 },
      { query: /^update `login_codes` set/, changed: 1 },
      {
        query: /^update `users` set/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("`status` = 'active'");
        },
      },
      { query: /from `devices`.*for update$/ },
      {
        query: /^select `status` from `users`.*limit 1$/,
        row: { status: "active" },
      },
      { query: /^insert into `devices`/, changed: 1 },
      { query: /^insert into `sessions`/, changed: 1 },
      commit,
    ]);
    const result = await claimLogin(
      fixture.db,
      { ...claimProof, code: "87654321" },
      meta,
    );
    expect(result?.userId).toBe(ownerId);
    expect(result?.name).toBe("Owner");
    expect(result?.session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    fixture.done();
  });
});

describe("owner-only code list", () => {
  const env: TelegramAuthorityEnvironment = {
    TELEGRAM_ADMIN_ID: "12345",
    TELEGRAM_WEBHOOK_SECRET: "code-list-test-secret".padEnd(32, "x"),
  };
  const actor = createTelegramActor(env, env.TELEGRAM_WEBHOOK_SECRET, {
    updateId: 70,
    actorId: 12345,
    chatId: 12345,
    chatType: "private",
    messageTimestamp: Math.floor(Date.now() / 1000),
  });
  if (!actor) throw new Error("actor_factory_failed");
  const managementActor: TelegramManagementActor = {
    source: "telegram",
    env,
    telegram: actor,
  };

  test("lists live request metadata without revealing codes and writes no audit events", async () => {
    const row = await loginCodeRow();
    row.name = "Ravi";
    row.phone = "+919876543210";
    const fixture = database([
      begin,
      {
        query: /from `login_codes` inner join `users`/,
        row,
        inspect: (sql) => {
          expect(sql).toContain("`users`.`auth_version`");
        },
      },
      commit,
    ]);
    const page = await listLoginCodes(fixture.db, managementActor);
    expect(page.codes).toEqual([
      {
        requestId,
        userId,
        name: "Ravi",
        phone: "+919876543210",
        deviceLabel: meta.label,
        createdAt: iso(-1000),
        expiresAt: iso(240_000),
      },
    ]);
    expect(page.codes[0]).not.toHaveProperty("code");
    expect(JSON.stringify(page)).not.toContain("12345678");
    fixture.done();
  });

  test("empty code list returns no codes and writes no audit events", async () => {
    const fixture = database([
      begin,
      { query: /from `login_codes` inner join `users`/ },
      commit,
    ]);
    expect(await listLoginCodes(fixture.db, managementActor)).toEqual({
      codes: [],
      nextCursor: null,
    });
    fixture.done();
  });
});
