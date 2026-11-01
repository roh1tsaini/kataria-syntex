import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { deliverOtp, type OtpDeliveryEnv } from "./otp-delivery";

const env: OtpDeliveryEnv = {
  TELEGRAM_ADMIN_ID: "123456789",
  TELEGRAM_BOT_TOKEN: "test-bot-token",
  PINGRAM_API_KEY: "test-sms-key",
  PINGRAM_FREE_ONLY: "true",
};
const phone = { type: "phone", value: "+919876543210" } as const;
const ownerOk = () => Response.json({ ok: true, result: {} });
const smsOk = () =>
  Response.json({ trackingId: "sms-1", messages: ["Accepted"] });

afterEach(() => mock.restore());

describe("automatic owner OTP delivery", () => {
  test("Telegram receives the code without a configured SMS sender", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      ownerOk(),
    );
    expect(
      await deliverOtp(
        {
          TELEGRAM_ADMIN_ID: env.TELEGRAM_ADMIN_ID,
          TELEGRAM_BOT_TOKEN: env.TELEGRAM_BOT_TOKEN,
        },
        phone,
        "123456",
      ),
    ).toEqual({
      telegram: true,
      sms: "unavailable",
      outcome: "delivered",
    });
    expect(transport).toHaveBeenCalledTimes(1);
    const body = transport.mock.calls[0]?.[1]?.body;
    expect(typeof body).toBe("string");
    if (typeof body !== "string") throw new Error("expected_json_body");
    const message: unknown = JSON.parse(body);
    expect(message).toEqual({
      chat_id: env.TELEGRAM_ADMIN_ID,
      text: "Kataria Syntex sign-in code\nAccount: +919876543210\nCode: 123456\nExpires in 5 minutes. Give this only to the approved staff member.",
    });
  });

  test("exhausted SMS credit cannot suppress the Telegram receipt", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(ownerOk())
      .mockResolvedValueOnce(new Response("", { status: 402 }));
    spyOn(console, "error").mockImplementation(() => undefined);
    expect(await deliverOtp(env, phone, "123456")).toEqual({
      telegram: true,
      sms: "unavailable",
      outcome: "delivered",
    });
    expect(transport.mock.calls[0]?.[0]).toContain("api.telegram.org");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  test("successful SMS survives a failed Telegram copy without claiming owner delivery", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(smsOk());
    const errors = spyOn(console, "error").mockImplementation(() => undefined);
    expect(await deliverOtp(env, phone, "123456")).toEqual({
      telegram: false,
      sms: "accepted",
      outcome: "delivered",
    });
    expect(transport).toHaveBeenCalledTimes(2);
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).not.toContain("123456");
    expect(logged).not.toContain(env.TELEGRAM_BOT_TOKEN);
    expect(logged).not.toContain(phone.value);
  });

  test("a timed-out SMS is not resent and owner delivery still succeeds", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(ownerOk())
      .mockRejectedValueOnce(new Error("provider may already have sent"));
    spyOn(console, "error").mockImplementation(() => undefined);
    expect(await deliverOtp(env, phone, "123456")).toEqual({
      telegram: true,
      sms: "uncertain",
      outcome: "delivered",
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  test("uncertain delivery is kept distinct when the owner copy also fails", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockRejectedValueOnce(new Error("lost response"));
    spyOn(console, "error").mockImplementation(() => undefined);
    expect(await deliverOtp(env, phone, "123456")).toEqual({
      telegram: false,
      sms: "uncertain",
      outcome: "uncertain",
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  test("SMS is not enabled until its free-only account configuration is confirmed", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      ownerOk(),
    );
    expect(
      await deliverOtp(
        { ...env, PINGRAM_FREE_ONLY: undefined },
        phone,
        "123456",
      ),
    ).toEqual({ telegram: true, sms: "unavailable", outcome: "delivered" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("missing delivery configuration is a failure, never a false send success", async () => {
    const transport = spyOn(globalThis, "fetch");
    spyOn(console, "error").mockImplementation(() => undefined);
    expect(await deliverOtp({}, phone, "123456")).toEqual({
      telegram: false,
      sms: "unavailable",
      outcome: "failed",
    });
    expect(transport).not.toHaveBeenCalled();
  });

  test("legacy email identifiers receive an owner copy, never an email send", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      ownerOk(),
    );
    expect(
      await deliverOtp(
        env,
        { type: "email", value: "staff@example.com" },
        "123456",
      ),
    ).toEqual({ telegram: true, sms: "unavailable", outcome: "delivered" });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0]).toContain("api.telegram.org");
  });

  test("a provider error message never reaches operational logs", async () => {
    spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          ok: false,
          error_code: 400,
          description: "secret 123456",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          trackingId: "error-1",
          error: { code: "123456", message: "recipient +919876543210" },
        }),
      );
    const errors = spyOn(console, "error").mockImplementation(() => undefined);
    expect((await deliverOtp(env, phone, "123456")).outcome).toBe("failed");
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).not.toContain("123456");
    expect(logged).not.toContain(phone.value);
    expect(logged).not.toContain(env.PINGRAM_API_KEY);
  });
});
