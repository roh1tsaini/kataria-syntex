import { describe, expect, test } from "bun:test";
import { app } from "../../src/server/index";
import { APP_VERSION, MIN_APP_VERSION } from "../../src/server/lib/app-version";

const headers = { "X-App-Version": APP_VERSION };
const permissionsPolicy =
  "camera=(self), microphone=(), geolocation=(), display-capture=(), payment=(), accelerometer=(), gyroscope=(), magnetometer=(), midi=(), usb=(), serial=(), hid=()";

describe("real Hono API boundary without database credentials", () => {
  test("health is public and does not reveal database or secret details", async () => {
    const response = await app.request("/api/health");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("permissions-policy")).toBe(permissionsPolicy);
    expect(await response.json()).toMatchObject({ ok: true });
  });
  test("static assets carry the same permissions policy on every path", async () => {
    const rules = await Bun.file(
      new URL("../../public/_headers", import.meta.url),
    ).text();
    const globalRule = rules
      .split(/\r?\n\r?\n/)
      .find((rule) => rule.startsWith("/*\n") || rule.startsWith("/*\r\n"));
    expect(globalRule?.split(/\r?\n/)).toContain(
      `  Permissions-Policy: ${permissionsPolicy}`,
    );
    expect(rules.match(/^\s+Permissions-Policy:/gim)).toHaveLength(1);
  });
  test.each([
    ["GET", "/api/companies"],
    ["POST", "/api/companies"],
    ["GET", "/api/parties"],
    ["POST", "/api/parties"],
    ["GET", "/api/qualities"],
    ["POST", "/api/qualities"],
    ["GET", "/api/masters/company"],
    ["POST", "/api/masters/company"],
    ["PUT", "/api/masters/company/record-id"],
    ["GET", "/api/masters/company/record-id/history"],
    ["GET", "/api/raw-material?company=company-id"],
    ["POST", "/api/raw-material"],
    ["PUT", "/api/raw-material/record-id"],
    ["DELETE", "/api/raw-material/record-id"],
    ["GET", "/api/raw-material/record-id/history"],
    ["GET", "/api/raw-material/record-id/stock"],
    ["POST", "/api/raw-material/record-id/physical-check"],
    ["POST", "/api/raw-material/record-id/weight-correction"],
    ["POST", "/api/raw-material/record-id/versions/1/restore"],
    ["GET", "/api/job-work?company=company-id"],
    ["GET", "/api/job-work/balances?company=company-id&sendId=send-id"],
    ["POST", "/api/job-work/complete"],
    ["POST", "/api/job-work/responsibility"],
    ["GET", "/api/job-work/responsibility?company=company-id&sendId=send-id"],
    [
      "GET",
      "/api/job-work/responsibility/history?company=company-id&sendId=send-id",
    ],
    ["GET", "/api/job-work/responsibility/operations/record-id"],
    ["GET", "/api/job-work/operations/record-id"],
    ["GET", "/api/job-work/arrivals?company=company-id"],
    ["POST", "/api/job-work/arrivals"],
    ["GET", "/api/job-work/arrivals/record-id?company=company-id"],
    ["PUT", "/api/job-work/arrivals/record-id"],
    ["GET", "/api/job-work/arrivals/operations/record-id"],
    ["POST", "/api/job-work/send"],
    ["GET", "/api/job-work/record-id/history"],
    ["GET", "/api/recycle-bin"],
    ["POST", "/api/recycle-bin/raw_entry/record-id/restore"],
    ["GET", "/api/auth/me"],
    ["GET", "/api/auth/devices"],
    ["DELETE", "/api/auth/devices/device-id"],
  ])(
    "%s %s rejects unauthenticated access before touching the database",
    async (method, path) => {
      const response = await app.request(path, { method, headers });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );
  test.each([undefined, "0.0", "malformed", "999.99oops"])(
    "stale or malformed build %j receives the live update floor",
    async (version) => {
      const response = await app.request("/api/companies", {
        headers: version ? { "X-App-Version": version } : {},
      });
      expect(response.status).toBe(426);
      expect(await response.json()).toEqual({
        error: "update_required",
        minVersion: MIN_APP_VERSION,
      });
    },
  );
  test("unknown API paths return JSON rather than the SPA document", async () => {
    const response = await app.request("/api/not-a-route", { headers });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });
  test.each(["https://localhost", "https://evil.invalid", "null"])(
    "preflight trusts only the configured Android origin: %s",
    async (origin) => {
      const response = await app.request("/api/raw-material", {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers":
            "authorization,content-type,x-app-version,x-platform,x-operation-id,x-operation-created-at",
        },
      });
      expect(response.status).toBe(204);
      expect(response.headers.get("permissions-policy")).toBe(
        permissionsPolicy,
      );
      expect(response.headers.get("access-control-allow-origin")).toBe(
        origin === "https://localhost" ? origin : null,
      );
      if (origin === "https://localhost") {
        expect(
          response.headers.get("access-control-allow-headers")?.toLowerCase(),
        ).toContain("x-app-version");
        const allowedHeaders = response.headers
          .get("access-control-allow-headers")
          ?.toLowerCase()
          .split(",")
          .map((header) => header.trim());
        expect(allowedHeaders).toEqual(
          expect.arrayContaining(["x-operation-id", "x-operation-created-at"]),
        );
        expect(response.headers.get("access-control-allow-credentials")).toBe(
          "true",
        );
      }
    },
  );
  test.each([
    "/api/auth/lookup",
    "/api/auth/otp/request",
    "/api/auth/otp/verify",
    "/api/auth/signup",
  ])(
    "malformed JSON on %s is a client error, including for stale builds",
    async (path) => {
      const response = await app.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{broken",
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: expect.any(String),
      });
    },
  );
});
