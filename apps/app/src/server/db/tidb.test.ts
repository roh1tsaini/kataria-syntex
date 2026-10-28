import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { createUserWithOtp } from "../auth/signup";
import { consumeVerifiedOtp } from "../auth/otp";
import { claimQrLogin } from "../auth/qr-login";
import { saveRegistrationsEnabled } from "../auth/registration";
import { consumeBudgetsStrict, reserveBudgetsStrict } from "../lib/rate-limit";
import { appendVersion } from "../lib/history";
import { isDuplicateKey, type Database } from "../lib/db";
import { companies } from "./schema";

type Step = {
  query: RegExp;
  rows?: string[][];
  types?: { name: string; type: string }[];
  changed?: number;
  error?: { code: string; message: string };
};

/** Exercise the real Drizzle adapter and TiDB HTTP driver without credentials. */
function scriptedDatabase(steps: Step[]): { db: Database; done: () => void } {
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
        throw new Error("invalid_test_request");
      const step = steps[index++];
      if (!step) throw new Error("unexpected_test_query");
      expect(body.query).toMatch(step.query);
      // Every statement in an interactive transaction must retain its session.
      if (steps[0]?.query.test("BEGIN") && index > 1)
        expect(init?.headers["TiDB-Session"]).toBe("test-session");
      return Response.json(
        step.error ?? {
          rows: step.rows ?? [],
          types: step.types ?? [],
          rowsAffected: step.changed ?? 0,
        },
        {
          status: step.error ? 400 : 200,
          headers: { "TiDB-Session": "test-session" },
        },
      );
    },
  });
  return {
    db: drizzle({ client }),
    done: () => expect(index).toBe(steps.length),
  };
}

const signup = {
  userId: "user-id",
  identifier: { type: "email" as const, value: "user@example.invalid" },
  name: "Test user",
  passwordHash: "test-password-hash",
  otpId: "otp-id",
  otpHash: "test-otp-hash",
};
const begin: Step = { query: /^BEGIN$/ };
const registrationOpen: Step = {
  query: /^select .*app_settings.*for update$/,
  rows: [["on"]],
  types: [{ name: "value", type: "VARCHAR" }],
};
const consumeOtp: Step = {
  query:
    /^update `otp_codes`.*`consumed_at` is null.*`verified_at` is not null.*`expires_at` > /,
  changed: 1,
};

describe("TiDB auth and transaction contracts", () => {
  test("signup consumes its OTP and inserts its user before committing", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      registrationOpen,
      consumeOtp,
      { query: /^insert into `users`/, changed: 1 },
      { query: /^COMMIT$/ },
    ]);
    expect(await createUserWithOtp(db, signup)).toBe("ok");
    done();
  });

  test("a duplicate account rolls back OTP consumption and remains recognizable through Drizzle", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      registrationOpen,
      consumeOtp,
      {
        query: /^insert into `users`/,
        error: { code: "1062", message: "Duplicate entry" },
      },
      { query: /^ROLLBACK$/ },
    ]);
    let duplicate = false;
    try {
      await createUserWithOtp(db, signup);
    } catch (error) {
      duplicate = isDuplicateKey(error);
    }
    expect(duplicate).toBe(true);
    done();
  });

  test("a lost OTP claim cannot insert a user", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      registrationOpen,
      { ...consumeOtp, changed: 0 },
      { query: /^COMMIT$/ },
    ]);
    expect(await createUserWithOtp(db, signup)).toBe("otp_not_verified");
    done();
  });

  test("a fresh database with no registration setting blocks signup", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      { ...registrationOpen, rows: [] },
      { query: /^COMMIT$/ },
    ]);
    expect(await createUserWithOtp(db, signup)).toBe("registration_closed");
    done();
  });

  test("saving an unchanged registration switch accepts MySQL's zero changed rows", async () => {
    const { db, done } = scriptedDatabase([
      {
        query: /^insert into `app_settings`.*on duplicate key update/,
        changed: 0,
      },
    ]);
    await saveRegistrationsEnabled(db, false);
    done();
  });

  test("OTP consumption interprets the HTTP driver's affected-row count", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    const { db, done } = scriptedDatabase([
      {
        query: /^select .*otp_codes/,
        rows: [
          [
            "otp-id",
            "user@example.invalid",
            "hash",
            "0",
            future,
            future,
            "",
            future,
          ],
        ],
        types: [
          "id",
          "identifier",
          "code",
          "attempts",
          "expires_at",
          "verified_at",
          "consumed_at",
          "created_at",
        ].map((name) => ({
          name,
          type: name === "attempts" ? "INT" : "VARCHAR",
        })),
      },
      { query: /^update `otp_codes`.*`consumed_at` is null/, changed: 1 },
    ]);
    expect(await consumeVerifiedOtp(db, signup.identifier)).toBe(true);
    done();
  });

  test("a lost QR claim cannot create a device or session", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    const { db, done } = scriptedDatabase([
      {
        query: /^select .*qr_logins/,
        rows: [
          [
            "qr-id",
            "CODE",
            "proof-hash",
            "Test",
            "approved",
            "",
            "user-id",
            "user-id",
            future,
            "",
            future,
            future,
          ],
        ],
        types: [
          "id",
          "code",
          "claim_secret_hash",
          "device_label",
          "status",
          "identifier",
          "granted_to",
          "approved_by",
          "approved_at",
          "claimed_at",
          "expires_at",
          "created_at",
        ].map((name) => ({ name, type: "VARCHAR" })),
      },
      { query: /^update `qr_logins`.*`claimed_at` is null/, changed: 0 },
    ]);
    expect(
      await claimQrLogin(db, "CODE", "proof-hash", {
        label: "Test",
        platform: "web",
      }),
    ).toEqual({ status: "not_found" });
    done();
  });

  test("a failed history insert rolls back the associated business write", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      { query: /^insert into `companies`/, changed: 1 },
      {
        query:
          /^select `version` from `history`.*order by .*desc limit 1 for update$/,
        rows: [["2"]],
        types: [{ name: "version", type: "INT" }],
      },
      {
        query: /^insert into `history`.* 3, /,
        error: { code: "1062", message: "Duplicate version" },
      },
      { query: /^ROLLBACK$/ },
    ]);
    await expect(
      db.transaction(async (tx) => {
        const now = new Date().toISOString();
        await tx.insert(companies).values({
          id: "company-id",
          name: "Test",
          createdAt: now,
          updatedAt: now,
        });
        await appendVersion(tx, {
          entity: "company",
          recordId: "company-id",
          kind: "edit",
          data: { name: "Test" },
          userId: "user-id",
        });
      }),
    ).rejects.toThrow();
    done();
  });
});

describe("TiDB strict budgets", () => {
  const budget = { key: "test-budget", max: 2, windowMs: 60_000 };
  const sweep: Step = { query: /^delete from `rate_limits`/ };
  const ensureKey: Step = {
    query: /^insert into `rate_limits`.*on duplicate key update/,
  };
  const reset: Step = {
    query: /^update `rate_limits`.*`window_start` <= .* or .*`count` = 0/,
  };
  const increment: Step = {
    query: /^update `rate_limits`.*`count` = .*`count` \+ 1.*`count` < 2/,
  };

  test("an expired or empty window admits its first reservation", async () => {
    const { db, done } = scriptedDatabase([
      sweep,
      ensureKey,
      { ...reset, changed: 1 },
    ]);
    const result = await reserveBudgetsStrict(
      db,
      [budget],
      new Date("2090-01-01T00:00:00.000Z"),
    );
    expect(result.allowed).toBe(true);
    expect(result.reserved).toEqual([budget]);
    done();
  });

  test("an exhausted window cannot reserve another operation", async () => {
    const { db, done } = scriptedDatabase([sweep, ensureKey, reset, increment]);
    const result = await reserveBudgetsStrict(
      db,
      [budget],
      new Date("2090-01-01T00:10:00.000Z"),
    );
    expect(result.allowed).toBe(false);
    expect(result.reserved).toEqual([]);
    done();
  });

  test("storage failures fail closed", async () => {
    const { db, done } = scriptedDatabase([
      {
        ...ensureKey,
        error: { code: "1105", message: "Database unavailable" },
      },
    ]);
    await expect(consumeBudgetsStrict(db, [budget])).rejects.toThrow();
    done();
  });

  test("denying one budget refunds the other reservation", async () => {
    const { db, done } = scriptedDatabase([
      ensureKey,
      ensureKey,
      { ...reset, changed: 1 },
      reset,
      increment,
      {
        query: /^update `rate_limits` set `count` = CASE .* END where /,
        changed: 1,
      },
    ]);
    expect(
      await consumeBudgetsStrict(db, [
        budget,
        { ...budget, key: "second-budget" },
      ]),
    ).toBe(false);
    done();
  });
});
