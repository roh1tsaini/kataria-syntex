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
