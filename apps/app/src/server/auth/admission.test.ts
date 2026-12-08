import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Hono } from "hono";
import {
  issueLoginTicket,
  verifyBrowserChallenge,
  verifyLoginTicket,
} from "./admission";
import { APP_VERSION } from "../lib/app-version";
import { consumeFastBudget } from "../lib/fast-budget";
import { app } from "../index";
import type { Env } from "../env";
import type { AuthEnv } from "../routes/auth-shared";
import { AuthFlowError } from "./errors";

const key = "A".repeat(43);
const secret = "B".repeat(43);
const installation = "browser-installation";
const context = "ABCD-EFGH-JKMN-PQRS";
afterEach(() => mock.restore());

describe("pending login admission", () => {
  test("ticket binds context, claim secret, installation, expiry and key", async () => {
    const now = Date.now();
    const ticket = await issueLoginTicket(
      context,
      secret,
      installation,
      key,
      now,
    );
    expect(
      await verifyLoginTicket(ticket, context, secret, installation, key, now),
    ).toBe(true);
    expect(
      await verifyLoginTicket(ticket, "other", secret, installation, key, now),
    ).toBe(false);
    expect(
      await verifyLoginTicket(
        ticket,
        context,
        "C".repeat(43),
        installation,
        key,
        now,
      ),
    ).toBe(false);
    expect(
      await verifyLoginTicket(
        ticket,
        context,
        secret,
        "another-installation",
        key,
        now,
      ),
    ).toBe(false);
    expect(
      await verifyLoginTicket(
        ticket,
        context,
        secret,
        installation,
        key,
        now + 600_000,
      ),
    ).toBe(false);
    expect(
      await verifyLoginTicket(
        ticket,
        context,
        secret,
        installation,
        key,
        now - 1,
      ),
    ).toBe(false);
    expect(
      await verifyLoginTicket(
        ticket,
        context,
        secret,
        installation,
        "B".repeat(42) + "A",
        now,
      ),
    ).toBe(false);
    expect(ticket).not.toContain(secret);
  });
  test("malformed or tampered proofs fail without a database or configuration fallback", async () => {
    const ticket = await issueLoginTicket(context, secret, installation, key);
    const dot = ticket.lastIndexOf(".");
    const tampered =
      ticket.slice(0, dot + 1) +
      (ticket[dot + 1] === "A" ? "B" : "A") +
      ticket.slice(dot + 2);
    for (const changed of [
      "",
      "a.b",
      ticket + ".extra",
      tampered,
      "x".repeat(1500),
    ]) {
      expect(
        await verifyLoginTicket(changed, context, secret, installation, key),
      ).toBe(false);
    }
    await expect(
      issueLoginTicket(context, secret, installation, undefined),
    ).rejects.toMatchObject({ code: "auth_not_ready" });
    await expect(
      issueLoginTicket(context, secret, installation, "invalid-key"),
    ).rejects.toMatchObject({ code: "auth_not_ready" });
  });
  test("isolate shield has no daily quota and resets after its short window", () => {
    expect(consumeFastBudget("unit:burst", 2, 1000, 1000)).toBe(true);
    expect(consumeFastBudget("unit:burst", 2, 1000, 1001)).toBe(true);
    expect(consumeFastBudget("unit:burst", 2, 1000, 1002)).toBe(false);
    expect(consumeFastBudget("unit:other-device", 2, 1000, 1002)).toBe(true);
    expect(consumeFastBudget("unit:burst", 2, 1000, 2000)).toBe(true);
  });
  test.each([
    "/api/auth/password/login",
    "/api/auth/password/change",
    "/api/auth/otp/request",
    "/api/auth/otp/verify",
    "/api/auth/lookup",
    "/api/auth/qr/sms",
    "/api/auth/signup",
  ])(
    "retired independent authentication route %s cannot reach a database",
    async (path) => {
      const transport = spyOn(globalThis, "fetch");
      const response = await app.request(path, {
        method: "POST",
        body: "{}",
        headers: {
          "Content-Type": "application/json",
          "X-App-Version": APP_VERSION,
        },
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not_found" });
      expect(transport).not.toHaveBeenCalled();
    },
  );
  test.each([
    "/api/auth/qr/status",
    "/api/auth/owner/prove",
    "/api/auth/owner/enrollment/confirm",
  ])("invalid admission proof on %s is rejected before SQL", async (path) => {
    const transport = spyOn(globalThis, "fetch");
    const body = path.endsWith("/confirm")
      ? {
          identifier: "+919987654321",
          code: "123456",
          claimSecret: secret,
          requestId: "a9d9a6b0-8cc8-4dbc-94be-d83e75b92b83",
          totp: "123456",
          ticket: "invalid",
        }
      : {
          code: context,
          claimSecret: secret,
          ticket: "invalid",
          ...(path.endsWith("/prove")
            ? { totp: "123456", method: "telegram" }
            : {}),
        };
    const response = await app.request(
      path,
      {
        method: "POST",
        body: JSON.stringify(body),
        headers: {
          "Content-Type": "application/json",
          "X-Device-Fingerprint": installation,
        },
      },
      { TOTP_ENCRYPTION_KEY: key } as Env,
    );
    expect(response.status).toBe(400);
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("web-only Turnstile validation", () => {
  function challengeRouter() {
    const router = new Hono<AuthEnv>();
    router.post("/challenge", async (c) => {
      await verifyBrowserChallenge(
        c,
        (await c.req.json<{ token?: string }>()).token,
      );
      return c.json({ ok: true });
    });
    router.onError((error, c) =>
      error instanceof AuthFlowError
        ? c.json({ error: error.code }, error.status)
        : c.json({ error: "unexpected" }, 500),
    );
    return router;
  }
  const env = {
    TURNSTILE_SITE_KEY: "test-site-key",
    TURNSTILE_SECRET_KEY: "test-private-key",
  } as Env;
  const request = (headers: Record<string, string>, token?: string) =>
    challengeRouter().request(
      "https://app.example.invalid/challenge",
      {
        method: "POST",
        body: JSON.stringify({ token }),
        headers: { "Content-Type": "application/json", ...headers },
      },
      env,
    );
  test("browser requests need a matching provider action and hostname", async () => {
    const provider = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        success: true,
        hostname: "app.example.invalid",
        action: "app_login",
      }),
    );
    expect(
      (
        await request(
          { Origin: "https://app.example.invalid" },
          "response-token",
        )
      ).status,
    ).toBe(200);
    expect(provider).toHaveBeenCalledTimes(1);
    provider.mockResolvedValue(
      Response.json({
        success: true,
        hostname: "evil.invalid",
        action: "app_login",
      }),
    );
    expect(
      (await request({ "X-Platform": "web" }, "response-token")).status,
    ).toBe(403);
    provider.mockResolvedValue(
      Response.json({
        success: true,
        hostname: "app.example.invalid",
        action: "inquiry",
      }),
    );
    expect(
      (await request({ "X-Platform": "web" }, "response-token")).status,
    ).toBe(403);
  });
  test("native requests have no challenge handoff; a platform header cannot remove browser-origin checks", async () => {
    const provider = spyOn(globalThis, "fetch");
    expect(
      (await request({ Origin: "https://localhost", "X-Platform": "android" }))
        .status,
    ).toBe(200);
    expect((await request({ "X-Platform": "desktop" })).status).toBe(200);
    expect(
      (
        await request({
          Origin: "https://app.example.invalid",
          "X-Platform": "android",
        })
      ).status,
    ).toBe(403);
    expect(provider).not.toHaveBeenCalled();
  });
  test("provider rejection, malformed response or oversized response fails closed", async () => {
    const provider = spyOn(globalThis, "fetch");
    for (const response of [
      Response.json({ success: false }),
      new Response("not-json"),
      new Response("x".repeat(17000)),
    ]) {
      provider.mockResolvedValueOnce(response);
      expect(
        (await request({ "X-Platform": "web" }, "response-token")).status,
      ).toBe(403);
    }
  });
});
