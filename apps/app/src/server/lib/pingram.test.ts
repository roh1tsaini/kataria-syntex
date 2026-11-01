import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { sendOtpSms, SmsSendError } from "./pingram";

const accepted = () =>
  Response.json({ trackingId: "delivery-1", messages: ["Accepted"] });

afterEach(() => mock.restore());

describe("optional SMS sender", () => {
  test("sends a short OTP only to the supplied E.164 phone", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      accepted(),
    );
    await sendOtpSms("test-key", "+919876543210", "123456");
    expect(transport).toHaveBeenCalledTimes(1);
    const call = transport.mock.calls[0];
    expect(call?.[0]).toBe("https://api.eu.pingram.io/sms");
    const body = call?.[1]?.body;
    expect(typeof body).toBe("string");
    if (typeof body !== "string") throw new Error("expected_json_body");
    const message: unknown = JSON.parse(body);
    expect(message).toEqual({
      type: "otp",
      to: "+919876543210",
      message: "Kataria Syntex code: 123456. Expires in 5 minutes.",
    });
    expect(call?.[1]?.redirect).toBe("error");
  });

  test("missing configuration does not call the provider", async () => {
    const transport = spyOn(globalThis, "fetch");
    await expect(
      sendOtpSms("", "+919876543210", "123456"),
    ).rejects.toMatchObject({
      outcome: "unavailable",
      code: "sms_unconfigured",
    });
    expect(transport).not.toHaveBeenCalled();
  });

  test("invalid recipients and codes never leave the server", async () => {
    const transport = spyOn(globalThis, "fetch");
    await expect(
      sendOtpSms("test", "not-a-phone", "123456"),
    ).rejects.toBeInstanceOf(SmsSendError);
    await expect(
      sendOtpSms("test", "+919876543210", "1234567"),
    ).rejects.toBeInstanceOf(SmsSendError);
    expect(transport).not.toHaveBeenCalled();
  });

  test("provider credit exhaustion is unavailable, not an app message count", async () => {
    const transport = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("", { status: 402 }),
    );
    await expect(
      sendOtpSms("test", "+919876543210", "123456"),
    ).rejects.toMatchObject({
      outcome: "unavailable",
      code: "sms_credit_unavailable",
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("HTTP 200 with an error object is not a successful send", async () => {
    spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        trackingId: "failed-1",
        error: { code: "private-recipient-123456", message: "private" },
      }),
    );
    await expect(
      sendOtpSms("test", "+919876543210", "123456"),
    ).rejects.toMatchObject({
      outcome: "rejected",
      message: "sms_provider_rejected",
    });
  });

  test("a lost provider response is uncertain and is never retried", async () => {
    const transport = spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new Error("private-request-body-123456"),
    );
    await expect(
      sendOtpSms("test", "+919876543210", "123456"),
    ).rejects.toMatchObject({
      outcome: "uncertain",
      message: "sms_delivery_uncertain",
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  test("HTML, partial acknowledgements and oversized responses are uncertain", async () => {
    const transport = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("<html>private</html>"))
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(
        Response.json({
          trackingId: "delivery-1",
          messages: ["x".repeat(20_000)],
        }),
      );
    for (let i = 0; i < 3; i++) {
      await expect(
        sendOtpSms("test", "+919876543210", "123456"),
      ).rejects.toMatchObject({
        outcome: "uncertain",
        message: "sms_response_uncertain",
      });
    }
    expect(transport).toHaveBeenCalledTimes(3);
  });

  test("a larger provider allowance works beyond the previously proposed ten sends", async () => {
    const transport = spyOn(globalThis, "fetch");
    for (let i = 0; i < 15; i++) {
      transport.mockResolvedValueOnce(accepted());
      await sendOtpSms("test", "+919876543210", "123456");
    }
    expect(transport).toHaveBeenCalledTimes(15);
  });

  test("server errors do not assert that delivery definitely failed", async () => {
    spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("", { status: 502 }),
    );
    await expect(
      sendOtpSms("test", "+919876543210", "123456"),
    ).rejects.toMatchObject({
      outcome: "uncertain",
      code: "sms_provider_unavailable",
    });
  });
});
