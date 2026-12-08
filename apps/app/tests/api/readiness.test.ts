import { describe, expect, test } from "bun:test";
import { app } from "../../src/server/index";

describe("private readiness probe", () => {
  test("rejects missing or incorrect credentials before database access", async () => {
    for (const authorization of [undefined, "Bearer wrong", "Basic probe"]) {
      const response = await app.request(
        "/api/health/ready",
        { headers: authorization ? { Authorization: authorization } : {} },
        { STATUS_PROBE_TOKEN: "probe" },
      );
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
  });

  test("a probe without an app version header is not version-gated", async () => {
    const response = await app.request(
      "/api/health/ready",
      { headers: { "cf-connecting-ip": "203.0.113.20" } },
      { STATUS_PROBE_TOKEN: "probe" },
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  test("exceeding the per-IP probe budget returns the unauthorized shape before token comparison", async () => {
    const ip = { "cf-connecting-ip": "203.0.113.10" };
    let last: Response | undefined;
    for (let i = 0; i < 31; i++) {
      last = await app.request(
        "/api/health/ready",
        { headers: { ...ip, Authorization: "Bearer wrong" } },
        { STATUS_PROBE_TOKEN: "probe" },
      );
      expect(last.status).toBe(401);
    }
    // Even the correct token is refused with the same shape once the
    // budget is spent, and the database is never queried (not 503).
    const refused = await app.request(
      "/api/health/ready",
      { headers: { ...ip, Authorization: "Bearer probe" } },
      { STATUS_PROBE_TOKEN: "probe", DATABASE_URL: "invalid private value" },
    );
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: "unauthorized" });
  });

  test("probes without a client address get a separate budget per user agent", async () => {
    for (let i = 0; i < 31; i++) {
      const response = await app.request(
        "/api/health/ready",
        { headers: { Authorization: "Bearer wrong", "user-agent": "probe-a" } },
        { STATUS_PROBE_TOKEN: "probe" },
      );
      expect(response.status).toBe(401);
    }
    // The fallback key carries the user agent, so one noisy caller without a
    // client address cannot spend the budget of every other direct probe.
    const spent = await app.request(
      "/api/health/ready",
      { headers: { Authorization: "Bearer probe", "user-agent": "probe-a" } },
      { STATUS_PROBE_TOKEN: "probe", DATABASE_URL: "invalid private value" },
    );
    expect(spent.status).toBe(401);
    expect(await spent.json()).toEqual({ error: "unauthorized" });
    const separate = await app.request(
      "/api/health/ready",
      { headers: { Authorization: "Bearer probe", "user-agent": "probe-b" } },
      { STATUS_PROBE_TOKEN: "probe", DATABASE_URL: "invalid private value" },
    );
    expect(separate.status).toBe(503);
  });

  test("returns a sanitized failure when the database is unavailable", async () => {
    const response = await app.request(
      "/api/health/ready",
      { headers: { Authorization: "Bearer probe" } },
      { STATUS_PROBE_TOKEN: "probe", DATABASE_URL: "invalid private value" },
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ready: false,
      checkedAt: expect.any(String),
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
