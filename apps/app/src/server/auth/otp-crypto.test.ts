import { describe, expect, test } from "bun:test";
import { openLoginCode, sealLoginCode } from "./otp-crypto";

const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
describe("recoverable login code protection", () => {
  test("recovers a code only with its request and key; uses different nonces", async () => {
    const first = await sealLoginCode("00123456", "request-one", key);
    const second = await sealLoginCode("00123456", "request-one", key);
    expect(first).not.toContain("00123456");
    expect(first).not.toBe(second);
    expect(await openLoginCode(first, "request-one", key)).toBe("00123456");
    await expect(openLoginCode(first, "request-two", key)).rejects.toThrow(
      "auth_not_ready",
    );
    await expect(
      openLoginCode(
        first,
        "request-one",
        "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEB",
      ),
    ).rejects.toThrow();
  });
  test("rejects tampering, malformed envelopes and missing configuration", async () => {
    const envelope = await sealLoginCode("12345678", "request", key);
    const parts = envelope.split(".");
    const payload = parts[2] ?? "";
    await expect(
      openLoginCode(
        `${parts[0]}.${parts[1]}.${payload[0] === "A" ? "B" : "A"}${payload.slice(1)}`,
        "request",
        key,
      ),
    ).rejects.toThrow();
    await expect(openLoginCode("v1.bad.bad", "request", key)).rejects.toThrow();
    await expect(
      sealLoginCode("12345678", "request", undefined),
    ).rejects.toThrow("auth_not_ready");
  });
});
