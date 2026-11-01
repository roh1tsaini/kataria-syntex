import { afterEach, describe, expect, test } from "bun:test";
import {
  maintainStatus,
  publishSummary,
  RAW_SLOTS,
  recordChecks,
} from "./collector";
import { testD1 } from "./test-d1";
import { components, DAY, parseSummary, SLOT, STALE_AFTER } from "./summary";
import { collect, statusResponse, type Env, type ProbeFetch } from "./worker";

type Fixture = Awaited<ReturnType<typeof testD1>>;
const opened: Fixture[] = [];
afterEach(() => {
  for (const { sqlite } of opened.splice(0)) sqlite.close();
});
async function fixture() {
  const value = await testD1();
  opened.push(value);
  return value;
}
const now = Date.parse("2026-10-29T12:00:00.000Z");
const allUp = [true, true, true, true];
const allDown = [false, false, false, false];
function count(
  f: Fixture,
  table:
    | "status_observations"
    | "status_daily"
    | "status_incidents"
    | "status_states",
) {
  return (
    f.sqlite
      .query<{ total: number }, []>(`select count(*) as total from ${table}`)
      .get()?.total ?? 0
  );
}
async function summary(f: Fixture, at = now) {
  const response = await statusResponse({ DIAGNOSTICS_DB: f.client }, at);
  expect(response.status).toBe(200);
  const value: unknown = await response.json();
  return value;
}

describe("status collector through the real D1 query adapter", () => {
  test("first observation records all four components without inventing earlier checks", async () => {
    const f = await fixture();
    await recordChecks(f.client, now, allUp);
    await publishSummary(f.client);
    expect(count(f, "status_observations")).toBe(4);
    expect(count(f, "status_states")).toBe(4);
    expect(await summary(f)).toMatchObject({
      generatedAt: new Date(now).toISOString(),
      components: components.map((id) => ({
        id,
        healthy: true,
        days: [{ healthy: 1, observed: 1, expected: 145 }],
      })),
    });
  });

  test("concurrent duplicate slots count once and retain one winning result", async () => {
    const f = await fixture();
    await Promise.all([
      recordChecks(f.client, now, allDown),
      recordChecks(f.client, now + 1000, allUp),
    ]);
    expect(count(f, "status_observations")).toBe(4);
    expect(count(f, "status_incidents")).toBe(4);
    expect(
      f.sqlite.query("select healthy, observed from status_daily").all(),
    ).toEqual(components.map(() => ({ healthy: 0, observed: 1 })));
  });

  test("a delayed older collector cannot alter newer state, counts or recovery", async () => {
    const f = await fixture();
    let release: (() => void) | undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    f.hooks.beforeBatch = async () => {
      if (!held) {
        held = true;
        await barrier;
      }
    };
    const delayed = recordChecks(f.client, now, allDown);
    await recordChecks(f.client, now + SLOT, allUp);
    release?.();
    await delayed;
    expect(count(f, "status_observations")).toBe(4);
    expect(count(f, "status_incidents")).toBe(0);
    await publishSummary(f.client);
    expect(await summary(f, now + SLOT)).toMatchObject({
      generatedAt: new Date(now + SLOT).toISOString(),
      components: components.map((id) => ({
        id,
        healthy: true,
        days: [{ observed: 1 }],
      })),
    });
  });

  test("failure halfway through an atomic batch leaves no partial samples or cursor", async () => {
    const f = await fixture();
    f.hooks.fail = (sql) => sql.startsWith('insert into "status_states"');
    await expect(recordChecks(f.client, now, allDown)).rejects.toThrow();
    expect(count(f, "status_observations")).toBe(0);
    expect(count(f, "status_daily")).toBe(0);
    expect(count(f, "status_incidents")).toBe(0);
    f.hooks.fail = undefined;
    await recordChecks(f.client, now, allDown);
    expect(count(f, "status_observations")).toBe(4);
  });

  test("missed slots stay unobserved, and an outage closes at the first observed recovery", async () => {
    const f = await fixture();
    await recordChecks(f.client, now, allUp);
    await recordChecks(f.client, now + SLOT, allDown);
    await recordChecks(f.client, now + 5 * SLOT, allDown);
    await recordChecks(f.client, now + 10 * SLOT, allUp);
    await publishSummary(f.client);
    expect(await summary(f, now + 10 * SLOT)).toMatchObject({
      components: components.map((id) => ({
        id,
        days: [{ healthy: 2, observed: 4, expected: 155 }],
      })),
      incidents: [...components]
        .sort()
        .reverse()
        .map((component) => ({
          component,
          startedAt: new Date(now + SLOT).toISOString(),
          endedAt: new Date(now + 10 * SLOT).toISOString(),
          previousCheck: new Date(now).toISOString(),
        })),
    });
  });

  test("daily counts survive raw sample expiry; cleanup statements have finite batches", async () => {
    const f = await fixture();
    const insert = f.sqlite.prepare(
      "insert into status_observations values (?, ?, ?)",
    );
    f.sqlite.transaction(() => {
      for (let slot = 0; slot < RAW_SLOTS; slot++)
        for (const id of components) insert.run(id, now + slot * SLOT, 1);
    })();
    await recordChecks(f.client, now + RAW_SLOTS * SLOT, allUp);
    await maintainStatus(f.client, now + RAW_SLOTS * SLOT);
    expect(count(f, "status_observations")).toBe(4 * RAW_SLOTS);
    expect(count(f, "status_daily")).toBe(4);
    expect(f.queries.some((query) => /offset/i.test(query))).toBe(false);
    expect(
      f.queries
        .filter((query) => query.startsWith("delete"))
        .every((query) => /limit \?/.test(query)),
    ).toBe(true);
  });

  test("daily and incident expiry is bounded after a long outage and excluded from publication", async () => {
    const f = await fixture();
    for (let index = 0; index < 40; index++) {
      f.sqlite
        .prepare("insert into status_daily values (?, ?, 1, 1)")
        .run(
          "app_api",
          new Date(now - (100 + index) * DAY).toISOString().slice(0, 10),
        );
      f.sqlite
        .prepare("insert into status_incidents values (?, ?, ?, null, null)")
        .run(`old:${index}`, "app_api", now - (100 + index) * DAY);
    }
    await recordChecks(f.client, now, allUp);
    await maintainStatus(f.client, now);
    expect(count(f, "status_daily")).toBe(28);
    expect(count(f, "status_incidents")).toBe(24);
    await publishSummary(f.client);
    expect(await summary(f)).toMatchObject({
      incidents: [],
      components: components.map((id) => ({ id, days: [{ observed: 1 }] })),
    });
  });

  test("incident storage stays below its cap without an offset scan", async () => {
    const f = await fixture();
    const insert = f.sqlite.prepare(
      "insert into status_incidents values (?, ?, ?, ?, null)",
    );
    f.sqlite.transaction(() => {
      for (let index = 0; index < 500; index++)
        insert.run(
          `past:${index}`,
          "app_api",
          now - (index + 1) * SLOT,
          now - index * SLOT,
        );
    })();
    await recordChecks(f.client, now, allDown);
    await maintainStatus(f.client, now);
    expect(count(f, "status_incidents")).toBeLessThanOrEqual(500);
    expect(count(f, "status_incidents")).toBeGreaterThanOrEqual(480);
  });

  test("collector probes fixed targets, then records one atomic result", async () => {
    const f = await fixture();
    const seen: string[] = [];
    const fetcher: ProbeFetch = async (input) => {
      const url = String(input);
      seen.push(url);
      return url.endsWith("/api/health/ready")
        ? Response.json({ ready: true, checkedAt: new Date(now).toISOString() })
        : new Response("static");
    };
    await collect(
      {
        DIAGNOSTICS_DB: f.client,
        APP_ORIGIN: "https://app.example",
        WEBSITE_ORIGIN: "https://web.example",
        STATUS_PROBE_TOKEN: "private",
      } as Env,
      now,
      fetcher,
    );
    expect(seen).toEqual([
      "https://app.example/",
      "https://app.example/api/health/ready",
      "https://web.example/",
      "https://web.example/api/health/ready",
    ]);
    expect(count(f, "status_observations")).toBe(4);
  });

  test("stale summaries become unknown and the public view reads only one materialized row", async () => {
    const f = await fixture();
    await recordChecks(f.client, now, allUp);
    await publishSummary(f.client);
    f.queries.length = 0;
    expect(await summary(f, now + STALE_AFTER + 1)).toMatchObject({
      components: components.map((id) => ({ id, healthy: null })),
    });
    expect(f.queries).toHaveLength(1);
    expect(f.queries[0]).toContain('"status_summary"');
  });

  test("D1 failures and corrupt or oversized public data fail closed without private details", async () => {
    const f = await fixture();
    const missing = await statusResponse({ DIAGNOSTICS_DB: f.client }, now);
    expect(missing.status).toBe(503);
    f.hooks.fail = () => true;
    const failed = await statusResponse({ DIAGNOSTICS_DB: f.client }, now);
    expect(await failed.text()).toBe('{"error":"status_unavailable"}');
    f.hooks.fail = undefined;
    for (const payload of [
      '{"private":"database secret"}',
      "x".repeat(65_537),
    ]) {
      f.sqlite
        .prepare("insert or replace into status_summary values (1, ?, ?)")
        .run(now, payload);
      expect(
        (await statusResponse({ DIAGNOSTICS_DB: f.client }, now)).status,
      ).toBe(503);
    }
  });

  test("a delayed summary cannot overwrite a newer published observation", async () => {
    const f = await fixture();
    await recordChecks(f.client, now, allDown);
    let resume: (() => void) | undefined;
    let reached: (() => void) | undefined;
    const barrier = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let held = false;
    f.hooks.beforeRun = async (sql) => {
      if (!held && sql.startsWith('insert into "status_summary"')) {
        held = true;
        reached?.();
        await barrier;
      }
    };
    const delayed = publishSummary(f.client);
    await waiting;
    await recordChecks(f.client, now + SLOT, allUp);
    await publishSummary(f.client);
    resume?.();
    await delayed;
    expect(await summary(f, now + SLOT)).toMatchObject({
      generatedAt: new Date(now + SLOT).toISOString(),
      components: components.map((id) => ({ id, healthy: true })),
    });
  });

  test("public data is reconstructed without private or unexpected fields", async () => {
    const f = await fixture();
    await recordChecks(f.client, now, allUp);
    await publishSummary(f.client);
    const stored = f.sqlite
      .query<{ payload: string }, []>("select payload from status_summary")
      .get();
    if (!stored) throw new Error("missing_test_summary");
    const input: unknown = JSON.parse(stored.payload);
    const value = parseSummary(input, now);
    if (!value) throw new Error("invalid_test_summary");
    const withPrivateFields = {
      ...value,
      privateToken: "do-not-publish",
      components: value.components.map((row) => ({
        ...row,
        origin: "private-database",
        days: row.days.map((day) => ({ ...day, error: "private-stack" })),
      })),
    };
    f.sqlite
      .prepare("update status_summary set payload = ?")
      .run(JSON.stringify(withPrivateFields));
    const body = await (
      await statusResponse({ DIAGNOSTICS_DB: f.client }, now)
    ).text();
    expect(body).not.toContain("do-not-publish");
    expect(body).not.toContain("private-database");
    expect(body).not.toContain("private-stack");
  });
});
