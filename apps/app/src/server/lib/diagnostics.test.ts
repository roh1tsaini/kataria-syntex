import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { app } from "../index";
import type { Env } from "../env";
import { APP_VERSION } from "./app-version";
import { testD1 } from "./test-d1";
import {
  clientDiagnosticSchema,
  diagnosticFrames,
  listDiagnostics,
  maintainDiagnostics,
  recordDiagnostic,
} from "./diagnostics";
import { diagnosticRoute } from "./diagnostic-alert";

const sample = {
  code: "client_error",
  category: "client",
  platform: "web",
  route: "/orders",
} as const;
async function setup() {
  const db = await testD1();
  // The harness applies every migration in order; one that stops before the
  // diagnostics migration still needs these tables.
  const tables = db.sqlite
    .query<{ name: string }, []>("select name from sqlite_master")
    .all();
  if (!tables.some((table) => table.name === "diagnostic_budget"))
    db.sqlite.exec(
      await Bun.file(
        new URL(
          "../../../diagnostics-migrations/0003_diagnostics.sql",
          import.meta.url,
        ),
      ).text(),
    );
  return db;
}
function mockSession(status: "active" | "disabled" = "active") {
  const now = new Date();
  const values = [
    "owner",
    "Owner",
    "+919987654321",
    null,
    status,
    "1",
    new Date(now.getTime() - 86_400_000).toISOString(),
    "session",
    "device",
    "Browser",
    "web",
    null,
    null,
    null,
    now.toISOString(),
    null,
  ];
  const types = [
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "INT",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
    "VARCHAR",
  ];
  const response = Response.json(
    {
      rows: [values],
      types: types.map((type, index) => ({
        name: `column_${index}`,
        type,
      })),
      rowsAffected: 0,
    },
    { headers: { "TiDB-Session": "test-session" } },
  );
  const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(response);
  return transport;
}
describe("private diagnostics", () => {
  afterEach(() => mock.restore());
  test("only allowlisted frame names survive; private paths, message, credentials and fields are absent", async () => {
    const error = new Error("private-code-and-password");
    error.stack =
      "Error: private-code-and-password\n at save (E:/private/account/apps/app/src/server/modules/masters.ts:88:4)\n at send (https://private.invalid/a?token=secret:10:2)\n at db (db.ts:10:1)";
    expect(diagnosticFrames(error)).toEqual(["masters.ts:88:4", "db.ts:10:1"]);
    const db = await setup();
    const correlationId = "45ee7dd9-36c1-4ec9-b466-85d56e4974de";
    await recordDiagnostic(db.client, sample, Date.now(), {
      frames: diagnosticFrames(error),
      correlationId,
    });
    const serialized = JSON.stringify(await listDiagnostics(db.client));
    expect(serialized).toContain(correlationId);
    expect(serialized).toContain("masters.ts:88:4");
    expect(serialized).not.toContain("private");
    expect(serialized).not.toContain("secret");
    expect(
      clientDiagnosticSchema.safeParse({ ...sample, frames: ["db.ts:10:1"] })
        .success,
    ).toBe(false);
  });
  test("diagnostic routes cover every production API area and module frames", () => {
    const error = new Error("boom");
    error.stack =
      "Error: boom\n at save (apps/app/src/server/modules/challan-drafts.ts:12:3)\n at write (apps/app/src/server/lib/bulk-write.ts:4:5)";
    expect(diagnosticFrames(error)).toEqual([
      "challan-drafts.ts:12:3",
      "bulk-write.ts:4:5",
    ]);
    expect(diagnosticRoute("/api/job-work/sends")).toBe("/api/job-work");
    expect(diagnosticRoute("/api/overview")).toBe("/api/overview");
    expect(diagnosticRoute("/api/search")).toBe("/api/search");
    expect(diagnosticRoute("/api/analysis")).toBe("/api/analysis");
    expect(diagnosticRoute("/api/recycle-bin")).toBe("/api/recycle-bin");
    expect(diagnosticRoute("/api/parties")).toBe("/api/parties");
    expect(diagnosticRoute("/api/qualities")).toBe("/api/qualities");
    expect(diagnosticRoute("/api/companies")).toBe("/api/companies");
    expect(diagnosticRoute("/api/health")).toBe("/api/health");
    expect(diagnosticRoute("/api/diagnostics")).toBe("/api/diagnostics");
    expect(diagnosticRoute("/api/telegram/webhook")).toBe("/api/telegram");
    expect(diagnosticRoute("/api/unknown")).toBe("unknown");
    for (const route of [
      "/job-work",
      "/analysis",
      "/recycle-bin",
      "/api/job-work",
      "/api/overview",
      "/api/search",
      "/api/analysis",
      "/api/recycle-bin",
      "/api/parties",
      "/api/qualities",
      "/api/companies",
      "/api/health",
      "/api/diagnostics",
      "/api/telegram",
    ] as const)
      expect(
        clientDiagnosticSchema.safeParse({ ...sample, route }).success,
      ).toBe(true);
  });
  test("distinct concurrent reports cannot overrun the final daily admissions", async () => {
    const db = await setup();
    const now = Date.now();
    db.sqlite
      .prepare("UPDATE diagnostic_budget SET day = ?, actions = 998")
      .run(Math.floor(now / 86_400_000));
    const results = await Promise.all(
      ["web", "android", "desktop", "server"].map((platform) =>
        recordDiagnostic(
          db.client,
          {
            ...sample,
            platform: platform as "web" | "android" | "desktop" | "server",
          },
          now,
        ),
      ),
    );
    expect(results.filter((result) => result.recorded)).toHaveLength(2);
    expect(
      (await listDiagnostics(db.client, undefined, now)).items,
    ).toHaveLength(2);
    expect(
      db.sqlite
        .query<{ actions: number }, []>("SELECT actions FROM diagnostic_budget")
        .get()?.actions,
    ).toBe(1000);
  });
  test("each hour keeps separate observations so old grouped counts expire", async () => {
    const db = await setup();
    const now = Date.now();
    await recordDiagnostic(db.client, sample, now);
    await recordDiagnostic(db.client, sample, now + 3_600_000);
    expect(
      (await listDiagnostics(db.client, undefined, now + 3_600_000)).items,
    ).toHaveLength(2);
    const cutoff = now + 30 * 86_400_000;
    expect(
      (await listDiagnostics(db.client, undefined, cutoff)).items,
    ).toHaveLength(1);
  });
  test("active users can read diagnostics and the session is checked before D1 reads", async () => {
    const db = await setup();
    mockSession("active");
    const result = await app.request(
      "/api/diagnostics",
      {
        headers: {
          Authorization: `Bearer ${"A".repeat(43)}`,
          "X-App-Version": APP_VERSION,
        },
      },
      {
        DATABASE_URL: "mysql://test:test@database.example.invalid/test",
        DIAGNOSTICS_DB: db.client,
      } as Env,
    );
    expect(result.status).toBe(200);
    expect(db.queries.length).toBe(1);
  });
  test("disabled accounts are rejected before D1 reads", async () => {
    const db = await setup();
    mockSession("disabled");
    const result = await app.request(
      "/api/diagnostics",
      {
        headers: {
          Authorization: `Bearer ${"A".repeat(43)}`,
          "X-App-Version": APP_VERSION,
        },
      },
      {
        DATABASE_URL: "mysql://test:test@database.example.invalid/test",
        DIAGNOSTICS_DB: db.client,
      } as Env,
    );
    expect(result.status).toBe(401);
    expect(db.queries.length).toBe(0);
  });
  test("diagnostics POST shares the bounded parser and groups alerts", async () => {
    const db = await setup();
    const body = JSON.stringify(sample);
    const max = 1024;
    const env = {
      DATABASE_URL: "mysql://test:test@database.example.invalid/test",
      DIAGNOSTICS_DB: db.client,
      TELEGRAM_GROUP_ID: "-12345",
      TELEGRAM_BOT_TOKEN: "test-token",
    };
    const pending: Promise<unknown>[] = [];
    function post(input: string, length?: string) {
      return app.request(
        "/api/diagnostics",
        {
          method: "POST",
          body: input,
          headers: {
            Authorization: `Bearer ${"A".repeat(43)}`,
            "Content-Type": "application/json",
            "X-App-Version": APP_VERSION,
            ...(length ? { "Content-Length": length } : {}),
          },
        },
        env,
        {
          props: {},
          waitUntil: (promise) => {
            pending.push(promise);
          },
          passThroughOnException: () => undefined,
        },
      );
    }
    const tooLong = body.padEnd(max + 1);
    expect((await post(tooLong, "1025")).status).toBe(400);
    expect((await post(tooLong, "16")).status).toBe(400);
    expect((await post(tooLong)).status).toBe(400);
    expect((await post("{")).status).toBe(400);
    expect(db.queries).toHaveLength(0);

    const transport = mockSession("active");
    const rejected = await post(
      JSON.stringify({ ...sample, frames: ["db.ts:10:1"] }),
    );
    expect(rejected.status).toBe(400);
    expect(db.queries).toHaveLength(0);
    expect(transport).toHaveBeenCalledTimes(1);
    transport.mockRestore();

    const first = mockSession("active");
    first.mockResolvedValueOnce(
      Response.json({ ok: true, result: { message_id: 1 } }),
    );
    expect((await post(body.padEnd(max))).status).toBe(204);
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(first).toHaveBeenCalledTimes(2);
    first.mockRestore();

    const repeat = mockSession("active");
    expect((await post(body)).status).toBe(204);
    expect(repeat).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(1);
    expect((await listDiagnostics(db.client)).items[0]?.occurrences).toBe(2);
  });
  test("aggregates concurrent reports and atomically claims alerts", async () => {
    const db = await setup();
    const now = Date.now();
    const results = await Promise.all(
      Array.from({ length: 30 }, () =>
        recordDiagnostic(db.client, sample, now),
      ),
    );
    expect(results.filter((r) => r.recorded)).toHaveLength(30);
    expect(results.filter((r) => r.alert)).toHaveLength(1);
    const listed = await listDiagnostics(db.client, undefined, now);
    expect(listed.items[0]?.occurrences).toBe(30);
    expect(
      (await recordDiagnostic(db.client, sample, now + 3600000)).alert,
    ).toBeDefined();
    expect(JSON.stringify(listed)).not.toContain("alertToken");
  });
  test("enforces atomic daily budget and row cap", async () => {
    const db = await setup();
    const now = Date.now();
    db.sqlite.exec(
      `UPDATE diagnostic_budget SET day = ${Math.floor(now / 86400000)}, actions = 999`,
    );
    const results = await Promise.all([
      recordDiagnostic(db.client, sample, now),
      recordDiagnostic(db.client, sample, now),
    ]);
    expect(results.filter((r) => r.recorded)).toHaveLength(1);
    db.sqlite.exec("UPDATE diagnostic_budget SET actions = 0, rows = 10000");
    expect(
      (
        await recordDiagnostic(
          db.client,
          { ...sample, platform: "android" },
          now,
        )
      ).recorded,
    ).toBe(false);
    expect((await recordDiagnostic(db.client, sample, now)).recorded).toBe(
      true,
    );
  });
  test("hides expired records and cleans only a bounded batch", async () => {
    const db = await setup();
    const now = Date.now();
    const insert = db.sqlite.prepare(
      "INSERT INTO diagnostics (id,code,category,platform,route,version,correlation_id,first_seen,last_seen,occurrences,alert_at,alert_token) VALUES (?, 'client_error', 'client', 'web', 'unknown', '0.1', 'id', ?, ?, 1, ?, 'token')",
    );
    const old = now - 31 * 86400000;
    for (let i = 0; i < 110; i++)
      insert.run(String(i).padStart(64, "0"), old, old, old);
    expect(
      (await listDiagnostics(db.client, undefined, now)).items,
    ).toHaveLength(0);
    await maintainDiagnostics(db.client, now);
    expect(
      db.sqlite
        .query<{ count: number }, []>(
          "SELECT count(*) AS count FROM diagnostics",
        )
        .get()?.count,
    ).toBe(10);
  });
  test("rejects unsafe fields and isolates database failures", async () => {
    expect(
      clientDiagnosticSchema.safeParse({ ...sample, stack: "secret" }).success,
    ).toBe(false);
    expect(
      clientDiagnosticSchema.safeParse({
        ...sample,
        route: "/orders?phone=123",
      }).success,
    ).toBe(false);
    const db = await setup();
    db.hooks.fail = () => true;
    expect(await recordDiagnostic(db.client, sample)).toEqual({
      recorded: false,
    });
    expect((await listDiagnostics(db.client)).available).toBe(false);
    await maintainDiagnostics(db.client);
  });
});
