import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../../src/server/index";
import { issueLoginTicket } from "../../src/server/auth/admission";
import type { Env } from "../../src/server/env";
import { APP_VERSION } from "../../src/server/lib/app-version";

// The durable sign-in budget is security code: one conditional write must keep
// the exact window, budget and rejection rule the sign-in start path relies on.

afterEach(() => mock.restore());

const WINDOW_MS = 15 * 60_000;
const BUDGET = 30;
const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
  TOTP_ENCRYPTION_KEY: "A".repeat(43),
} as Env;
const headers = {
  "X-App-Version": APP_VERSION,
  // A device fingerprint keeps the request off the browser Turnstile path.
  "X-Device-Fingerprint": "budget-test-device",
  "cf-connecting-ip": "203.0.113.60",
  "user-agent": "budget-test",
};

type BudgetRow = { count: number; windowStart: string };

function iso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function literal(query: string, pattern: RegExp): string {
  const match = pattern.exec(query)?.[1];
  if (!match) throw new Error(`missing literal in: ${query}`);
  return match;
}

/**
 * A `rate_limits` table model: the create statement only creates, and the one
 * conditional write restarts a stale or empty window or takes the next token
 * exactly as its SQL says. Every other statement answers empty rows.
 */
function budgetTransport() {
  const rows = new Map<string, BudgetRow>();
  const statements: string[] = [];
  const handler = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const parsed: unknown = JSON.parse(String(init?.body));
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !("query" in parsed) ||
      typeof parsed.query !== "string"
    )
      throw new Error("unexpected request body");
    const query = parsed.query;
    statements.push(query);
    let changed = 0;
    if (/^insert into `rate_limits`/i.test(query)) {
      const key = literal(query, /values \('([^']*)'/);
      if (!rows.has(key)) rows.set(key, { count: 0, windowStart: iso() });
    } else if (
      /^update `rate_limits` set `count` = CASE WHEN .* ELSE 0 END where/i.test(
        query,
      )
    ) {
      const key = literal(query, /`rate_limits`\.`key` = '([^']*)'/);
      const row = rows.get(key);
      if (row && row.count > 0) {
        row.count = row.count > 1 ? row.count - 1 : 0;
        changed = 1;
      }
    } else if (/^update `rate_limits`/i.test(query)) {
      const key = literal(query, /`rate_limits`\.`key` = '([^']*)'/);
      const cutoff = literal(query, /`window_start` > '([^']*)'/);
      const nowIso = literal(
        query,
        /then '([^']*)' else `rate_limits`\.`window_start`/,
      );
      const max = Number(literal(query, /`count` < (\d+)/));
      const row = rows.get(key);
      if (row) {
        const restart = row.windowStart <= cutoff || row.count === 0;
        if (restart || row.count < max) {
          if (restart) {
            row.count = 1;
            row.windowStart = nowIso;
          } else row.count += 1;
          changed = 1;
        }
      }
    }
    return Response.json(
      { rows: [], types: [], rowsAffected: changed },
      { headers: { "TiDB-Session": "test-session" } },
    );
  };
  spyOn(globalThis, "fetch").mockImplementation(
    handler as unknown as typeof fetch,
  );
  return { rows, statements };
}

function startSignIn() {
  return app.request(
    "/api/auth/login/start",
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        claimSecret: "A".repeat(43),
        identifier: "9876543210",
      }),
    },
    env,
  );
}

function rateLimitStatements(statements: readonly string[]): string[] {
  return statements.filter((query) => /`rate_limits`/.test(query));
}

describe("durable sign-in budget", () => {
  test("each reservation is a create plus one conditional write", async () => {
    const { statements } = budgetTransport();
    const response = await startSignIn();
    expect(response.status).not.toBe(429);
    const budget = rateLimitStatements(statements);
    expect(budget).toHaveLength(4);
    const inserts = budget.filter((query) =>
      /^insert into `rate_limits`/.test(query),
    );
    const updates = budget.filter((query) =>
      /^update `rate_limits`/.test(query),
    );
    expect(inserts).toHaveLength(2);
    expect(updates).toHaveLength(2);
    for (const reserve of updates) {
      // The window restart and the token both sit in that one write, and the
      // rejection rule keeps the window, the empty-window case and the budget.
      expect(reserve).toContain("`rate_limits`.`window_start` >");
      expect(reserve).toContain(`\`count\` < ${BUDGET}`);
      expect(reserve).toContain("`count` = 0");
      const cutoff = literal(reserve, /`window_start` > '([^']*)'/);
      const nowIso = literal(
        reserve,
        /then '([^']*)' else `rate_limits`\.`window_start`/,
      );
      expect(Date.parse(nowIso) - Date.parse(cutoff)).toBe(WINDOW_MS);
    }
    const keys = updates.map((query) =>
      literal(query, /`rate_limits`\.`key` = '([^']*)'/),
    );
    expect(new Set(keys).size).toBe(2);
    expect(keys.some((key) => key.startsWith("login:start:ip:"))).toBe(true);
    expect(keys.some((key) => key.startsWith("login:start:dev:"))).toBe(true);
  });

  test("the thirtieth start is allowed and the thirty-first is refused", async () => {
    const { rows, statements } = budgetTransport();
    for (let i = 0; i < BUDGET; i++) {
      const response = await startSignIn();
      expect(response.status).not.toBe(429);
    }
    const keys = [
      ...new Set(
        rateLimitStatements(statements)
          .filter((query) => /^update `rate_limits`/.test(query))
          .map((query) => literal(query, /`rate_limits`\.`key` = '([^']*)'/)),
      ),
    ];
    expect(keys).toHaveLength(2);
    for (const key of keys) expect(rows.get(key)?.count).toBe(BUDGET);
    const refused = await startSignIn();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "rate_limited" });
    // The refusal is the same conditional write changing nothing, so a spent
    // window can never be read as a fresh one.
    for (const key of keys) expect(rows.get(key)?.count).toBe(BUDGET);
  });

  test("an expired window admits the next start and starts over at one", async () => {
    const { rows, statements } = budgetTransport();
    for (let i = 0; i < BUDGET + 1; i++) await startSignIn();
    const keys = [
      ...new Set(
        rateLimitStatements(statements)
          .filter((query) => /^update `rate_limits`/.test(query))
          .map((query) => literal(query, /`rate_limits`\.`key` = '([^']*)'/)),
      ),
    ];
    for (const key of keys) {
      const row = rows.get(key);
      if (!row) throw new Error("missing budget row");
      row.windowStart = iso(-WINDOW_MS - 1000);
    }
    const response = await startSignIn();
    expect(response.status).not.toBe(429);
    for (const key of keys) {
      const row = rows.get(key);
      if (!row) throw new Error("missing budget row");
      expect(row.count).toBe(1);
      expect(Date.parse(row.windowStart)).toBeGreaterThan(Date.now() - 5000);
    }
  });

  test("a refunded token does not restart a live window", async () => {
    const { rows, statements } = budgetTransport();
    await startSignIn();
    const keys = [
      ...new Set(
        rateLimitStatements(statements)
          .filter((query) => /^update `rate_limits`/.test(query))
          .map((query) => literal(query, /`rate_limits`\.`key` = '([^']*)'/)),
      ),
    ];
    for (const key of keys) {
      const row = rows.get(key);
      if (!row) throw new Error("missing budget row");
      // A reservation that is refunded leaves a zero count inside a live
      // window, and the next start restarts that window exactly as it did
      // before.
      row.count = 0;
      row.windowStart = iso(-60_000);
    }
    await startSignIn();
    for (const key of keys) {
      const row = rows.get(key);
      if (!row) throw new Error("missing budget row");
      expect(row.count).toBe(1);
      expect(Date.parse(row.windowStart)).toBeGreaterThan(Date.now() - 5000);
    }
  });
});

describe("durable QR status budget", () => {
  const code = "ABCD-EFGH-JKMN-PQRS";
  const claimSecret = "B".repeat(43);
  const installationId = headers["X-Device-Fingerprint"];
  function poll(ticket: string) {
    return app.request(
      "/api/auth/qr/status",
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ code, claimSecret, ticket }),
      },
      env,
    );
  }
  async function ticket() {
    return issueLoginTicket(
      code,
      claimSecret,
      installationId,
      env.TOTP_ENCRYPTION_KEY,
    );
  }

  test("polls consume durable per-code and per-IP minute budgets", async () => {
    const { statements } = budgetTransport();
    const response = await poll(await ticket());
    expect(response.status).toBe(200);
    const budget = rateLimitStatements(statements);
    expect(budget).toHaveLength(4);
    const updates = budget.filter((query) =>
      /^update `rate_limits`/.test(query),
    );
    expect(updates).toHaveLength(2);
    const maxByKey = new Map(
      updates.map((query) => [
        literal(query, /`rate_limits`\.`key` = '([^']*)'/),
        Number(literal(query, /`count` < (\d+)/)),
      ]),
    );
    const keys = [...maxByKey.keys()];
    expect(keys.some((key) => key.startsWith("qr:status:ip:"))).toBe(true);
    expect(keys.some((key) => key.startsWith("qr:status:code:"))).toBe(true);
    for (const query of updates) {
      const key = literal(query, /`rate_limits`\.`key` = '([^']*)'/);
      expect(maxByKey.get(key)).toBe(
        key.startsWith("qr:status:ip:") ? 180 : 60,
      );
      const cutoff = literal(query, /`window_start` > '([^']*)'/);
      const nowIso = literal(
        query,
        /then '([^']*)' else `rate_limits`\.`window_start`/,
      );
      expect(Date.parse(nowIso) - Date.parse(cutoff)).toBe(60_000);
    }
  });

  test("the sixtieth poll for one code is allowed and the next is refused", async () => {
    const { rows, statements } = budgetTransport();
    const value = await ticket();
    for (let i = 0; i < 60; i++) {
      const response = await poll(value);
      expect(response.status).not.toBe(429);
    }
    const keys = [
      ...new Set(
        rateLimitStatements(statements)
          .filter((query) => /^update `rate_limits`/.test(query))
          .map((query) => literal(query, /`rate_limits`\.`key` = '([^']*)'/)),
      ),
    ];
    const codeKey = keys.find((key) => key.startsWith("qr:status:code:"));
    if (!codeKey) throw new Error("missing code budget key");
    expect(rows.get(codeKey)?.count).toBe(60);
    const refused = await poll(value);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "qr_rate_limited" });
  });
});
