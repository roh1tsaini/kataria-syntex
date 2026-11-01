import { describe, expect, test } from "bun:test";
import { connect } from "@tidbcloud/serverless";
import { drizzle } from "drizzle-orm/tidb-serverless";
import { getColumns } from "drizzle-orm";
import { requestEnrollment } from "../auth/enrollment";
import { claimQrLogin } from "../auth/qr-login";
import { saveRegistrationsEnabled } from "../auth/registration";
import { consumeBudgetsStrict, reserveBudgetsStrict } from "../lib/rate-limit";
import { appendVersion } from "../lib/history";
import { isDuplicateKey, type Database } from "../lib/db";
import { companies, qrLogins } from "./schema";
import { masterInputSchema } from "@kataria-syntex/shared";
import { saveMaster } from "../modules/masters";
import { fixtureAuth, writeAuthority } from "./auth-fixture";

type Step = {
  query: RegExp;
  optional?: boolean;
  rows?: (string | null)[][];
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
      // Periodic maintenance depends on isolate state, not test execution order.
      while (steps[index]?.optional && !steps[index]?.query.test(body.query))
        index++;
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

const begin: Step = { query: /^BEGIN$/ };
const businessAuth = fixtureAuth("test-user");
function writeSteps(): Step[] {
  return writeAuthority(businessAuth.userId).map(({ query, row }) => ({
    query,
    rows: [
      Object.values(row).map((value) =>
        value === null ? null : String(value),
      ),
    ],
    types: Object.entries(row).map(([name, value]) => ({
      name,
      type: typeof value === "number" ? "INT" : "VARCHAR",
    })),
  }));
}

function historyAllocation(version = 0): Step[] {
  return [
    {
      query: /^select .*history.*order by.*limit/,
      rows: version ? [[String(version)]] : [],
      types: [{ name: "version", type: "INT" }],
    },
    { query: /^insert into .history_version_counters/, changed: 1 },
    {
      query: /^select .*history_version_counters.*for update$/,
      rows: [[String(version)]],
      types: [{ name: "last_version", type: "INT" }],
    },
    { query: /^insert into .history_version_counters/, changed: 1 },
  ];
}

describe("TiDB master writes", () => {
  test("a company and its full detail snapshot commit together", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      {
        query:
          /^insert into `companies`.*`address`.*`gstin`.*`pan`.*`mobile`.*`terms`/,
        changed: 1,
      },
      ...historyAllocation(),
      { query: /^insert into `history`/, changed: 1 },
      { query: /^COMMIT$/ },
    ]);
    const input = masterInputSchema.parse({
      kind: "company",
      name: "Test company",
      address: "Surat",
      terms: "Receive in good condition",
    });
    expect(await saveMaster(db, input, businessAuth)).toMatchObject(input);
    done();
  });

  test("failed history rolls back the master rather than returning a saved record", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      { query: /^insert into `qualities`/, changed: 1 },
      ...historyAllocation(),
      {
        query: /^insert into `history`/,
        error: { code: "1062", message: "Conflicting version" },
      },
      { query: /^ROLLBACK$/ },
    ]);
    await expect(
      saveMaster(
        db,
        masterInputSchema.parse({ kind: "quality", name: "150/48" }),
        businessAuth,
      ),
    ).rejects.toThrow();
    done();
  });

  test("a delivery-location failure rolls back the party and its other locations", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      { query: /^insert into `parties`/, changed: 1 },
      { query: /^delete from `locations`/ },
      { query: /^insert into `locations`/, changed: 1 },
      {
        query: /^insert into `locations`/,
        error: {
          code: "1062",
          message: "Location already belongs to another party",
        },
      },
      { query: /^ROLLBACK$/ },
    ]);
    const input = masterInputSchema.parse({
      kind: "party",
      name: "Test party",
      locations: [
        {
          id: "location-a",
          name: "Factory",
          address: "Surat",
          isDefault: true,
        },
        {
          id: "location-b",
          name: "Warehouse",
          address: "Surat",
          isDefault: false,
        },
      ],
    });
    await expect(saveMaster(db, input, businessAuth)).rejects.toThrow();
    done();
  });

  test("a missing record cannot be edited or restored", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      ...writeSteps(),
      { query: /^select .*`companies`.*`deleted_at` is null.*for update$/ },
      { query: /^ROLLBACK$/ },
    ]);
    await expect(
      saveMaster(
        db,
        masterInputSchema.parse({ kind: "company", name: "Missing" }),
        businessAuth,
        "missing-id",
      ),
    ).rejects.toMatchObject({ code: "not_found" });
    done();
  });
});
const registrationOpen: Step = {
  query: /^select .*app_settings.*for update$/,
  rows: [["on"]],
  types: [{ name: "value", type: "VARCHAR" }],
};

describe("TiDB auth and transaction contracts", () => {
  test("public enrollment inserts a waiting request without creating an account or session", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      registrationOpen,
      { query: /^insert into `qr_logins`/, changed: 1 },
      { query: /^COMMIT$/ },
    ]);
    const result = await requestEnrollment(
      db,
      "+919987654321",
      "Staff",
      "c".repeat(64),
      {
        platform: "web",
        label: "Browser",
        installationId: "browser-installation",
      },
    );
    expect(result.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(result.code).toMatch(/^[A-Z2-9]{4}(?:-[A-Z2-9]{4}){3}$/);
    done();
  });

  test("a failed waiting-request insert rolls back enrollment and keeps driver errors recognizable", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      registrationOpen,
      {
        query: /^insert into `qr_logins`/,
        error: { code: "1062", message: "Duplicate entry" },
      },
      { query: /^ROLLBACK$/ },
    ]);
    let duplicate = false;
    try {
      await requestEnrollment(db, "+919987654321", "Staff", "c".repeat(64), {
        platform: "web",
        label: "Browser",
        installationId: "browser-installation",
      });
    } catch (error) {
      duplicate = isDuplicateKey(error);
    }
    expect(duplicate).toBe(true);
    done();
  });

  test("closed public registration rejects enrollment before creating a waiting request", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      { ...registrationOpen, rows: [["off"]] },
      { query: /^ROLLBACK$/ },
    ]);
    await expect(
      requestEnrollment(db, "+919987654321", "Staff", "c".repeat(64), {
        platform: "web",
        label: "Browser",
      }),
    ).rejects.toMatchObject({ code: "registration_closed" });
    done();
  });

  test("a fresh database with no registration setting blocks enrollment", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      { ...registrationOpen, rows: [] },
      { query: /^ROLLBACK$/ },
    ]);
    await expect(
      requestEnrollment(db, "+919987654321", "Staff", "c".repeat(64), {
        platform: "web",
        label: "Browser",
      }),
    ).rejects.toMatchObject({ code: "registration_closed" });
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

  test("a wrong QR claim secret cannot mutate the request", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    const columns = Object.values(getColumns(qrLogins));
    const record: Record<string, string | null> = {
      id: "qr-id",
      code: "ABCD-EFGH-JKMN-PQRS",
      claim_secret_hash: "proof-hash",
      device_label: "Test",
      status: "approved",
      expires_at: future,
      created_at: future,
    };
    const { db, done } = scriptedDatabase([
      {
        query: /^select .*qr_logins/,
        rows: [columns.map((column) => record[column.name] ?? null)],
        types: columns.map((column) => ({
          name: column.name,
          type: column.dataType.startsWith("number") ? "INT" : "VARCHAR",
        })),
      },
    ]);
    expect(
      await claimQrLogin(db, "abcd efgh jkmn pqrs", "wrong", {
        label: "Test",
        platform: "web",
      }),
    ).toEqual({ status: "pending", reason: "invalid_proof" });
    done();
  });

  test("a failed history insert rolls back the associated business write", async () => {
    const { db, done } = scriptedDatabase([
      begin,
      { query: /^insert into `companies`/, changed: 1 },
      ...historyAllocation(2),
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
  const sweep: Step = { query: /^delete from `rate_limits`/, optional: true };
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
      sweep,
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
      sweep,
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
