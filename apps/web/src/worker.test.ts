import { afterEach, describe, expect, mock, test } from "bun:test";
import { Database } from "bun:sqlite";
import worker from "./worker";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const payload = JSON.stringify({
  name: "Test buyer",
  email: "buyer@example.com",
  message: "A valid inquiry message",
  turnstileToken: "token",
});
const request = (body = payload) =>
  new Request("https://example.com/api/inquiry", {
    method: "POST",
    headers: { "cf-connecting-ip": "192.0.2.1" },
    body,
  });
function fixture() {
  const sqlite = new Database(":memory:");
  sqlite.run(
    `CREATE TABLE inquiries (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, company TEXT, email TEXT NOT NULL, phone TEXT, country TEXT, product TEXT, shade TEXT, quantity TEXT, message TEXT NOT NULL, ip TEXT, user_agent TEXT, created_at TEXT NOT NULL)`,
  );
  let calls = 0;
  const prepare = (query: string) => {
    calls++;
    return {
      bind: (...params: (string | number | null)[]) => ({
        run: async () => {
          const result = sqlite.query(query).run(...params);
          return { meta: { changes: result.changes } };
        },
        all: async () => ({ results: sqlite.query(query).all(...params) }),
        raw: async () => sqlite.query(query).values(...params),
      }),
    };
  };
  const assets = mock(async () => new Response("asset", { status: 404 }));
  return {
    sqlite,
    calls: () => calls,
    bindings: {
      INQUIRY_DB: { prepare } as unknown as D1Database,
      TURNSTILE_SECRET_KEY: "secret",
      STATUS_PROBE_TOKEN: "probe",
      ASSETS: { fetch: assets } as unknown as Fetcher,
    },
    assets,
  };
}
function verify(result: object) {
  globalThis.fetch = mock(async () =>
    Response.json(result),
  ) as unknown as typeof fetch;
}
const valid = { success: true, action: "inquiry", hostname: "example.com" };

describe("production worker with SQLite D1 adapter", () => {
  test("atomic concurrent admission and cutoff", async () => {
    const f = fixture();
    verify(valid);
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => worker.fetch(request(), f.bindings)),
    );
    expect(responses.filter((r) => r.status === 200)).toHaveLength(5);
    expect(responses.filter((r) => r.status === 429)).toHaveLength(7);
    expect(f.sqlite.query("SELECT count(*) AS n FROM inquiries").get()).toEqual(
      { n: 5 },
    );
    f.sqlite.run("UPDATE inquiries SET created_at = ?", [
      new Date(Date.now() - 901000).toISOString(),
    ]);
    expect((await worker.fetch(request(), f.bindings)).status).toBe(200);
    f.sqlite.close();
  });
  test("invalid, replay failure, hostname, missing key, failed database and bounded bodies", async () => {
    const f = fixture();
    for (const result of [
      { success: false, "error-codes": ["timeout-or-duplicate"] },
      { ...valid, action: "wrong" },
      { ...valid, hostname: "wrong" },
    ]) {
      verify(result);
      expect((await worker.fetch(request(), f.bindings)).status).toBe(403);
    }
    expect(f.calls()).toBe(0);
    expect(
      (
        await worker.fetch(request(), {
          ...f.bindings,
          TURNSTILE_SECRET_KEY: "",
        })
      ).status,
    ).toBe(503);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(9000));
        c.enqueue(new Uint8Array(9000));
        c.close();
      },
    });
    expect(
      (
        await worker.fetch(
          new Request("https://example.com/api/inquiry", {
            method: "POST",
            body: stream,
            duplex: "half",
          } as RequestInit),
          f.bindings,
        )
      ).status,
    ).toBe(400);
    globalThis.fetch = mock(
      async () => new Response("x".repeat(8193)),
    ) as unknown as typeof fetch;
    expect((await worker.fetch(request(), f.bindings)).status).toBe(503);
    verify(valid);
    f.sqlite.close();
    const response = await worker.fetch(request(), f.bindings);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("database");
  });
  test("readiness authenticates before SQL and API routing bypasses assets", async () => {
    const f = fixture();
    const url = "https://example.com/api/health/ready";
    expect((await worker.fetch(new Request(url), f.bindings)).status).toBe(401);
    expect(f.calls()).toBe(0);
    const ready = await worker.fetch(
      new Request(url, { headers: { authorization: "Bearer probe" } }),
      f.bindings,
    );
    expect(ready.status).toBe(200);
    // API replies are never cached and never sniffed into another type.
    expect(ready.headers.get("cache-control")).toBe("no-store");
    expect(ready.headers.get("x-content-type-options")).toBe("nosniff");
    expect(
      (
        await worker.fetch(
          new Request("https://example.com/api/unknown"),
          f.bindings,
        )
      ).status,
    ).toBe(404);
    expect(
      (await worker.fetch(new Request(url, { method: "POST" }), f.bindings))
        .status,
    ).toBe(404);
    expect(f.assets).not.toHaveBeenCalled();
    expect(
      (
        await worker.fetch(
          new Request("https://example.com/missing"),
          f.bindings,
        )
      ).status,
    ).toBe(404);
    expect(f.assets).toHaveBeenCalledTimes(1);
    f.sqlite.close();
  });
});
