import { describe, expect, test } from "bun:test";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  parseTotpSecret,
  totpCode,
  totpUri,
  verifyTotp,
} from "./totp";

const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const otherKey = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE";

describe("TOTP", () => {
  test("RFC 6238 SHA-1 vectors", async () => {
    for (const [seconds, expected] of [
      [59, "94287082"],
      [1111111109, "07081804"],
      [1111111111, "14050471"],
      [1234567890, "89005924"],
      [2000000000, "69279037"],
      [20000000000, "65353130"],
    ] as const) {
      expect(await totpCode(secret, Math.floor(seconds / 30), 8)).toBe(
        expected,
      );
    }
  });
  test("accepts only adjacent steps and newer counters", async () => {
    const now = 3000 * 1000;
    for (const offset of [-1, 0, 1]) {
      const counter = 100 + offset;
      const code = await totpCode(secret, counter);
      expect(await verifyTotp(secret, code, now, null)).toBe(counter);
      expect(await verifyTotp(secret, code, now, counter)).toBeNull();
      expect(await verifyTotp(secret, code, now, counter + 1)).toBeNull();
    }
    expect(
      await verifyTotp(secret, await totpCode(secret, 98), now, null),
    ).toBeNull();
    expect(
      await verifyTotp(secret, await totpCode(secret, 102), now, null),
    ).toBeNull();
    expect(await verifyTotp(secret, await totpCode(secret, 0), 0, null)).toBe(
      0,
    );
    expect(await verifyTotp(secret, "12345a", now, null)).toBeNull();
    await expect(verifyTotp(secret, "123456", -1, null)).rejects.toThrow(
      "invalid_totp_parameters",
    );
    await expect(verifyTotp(secret, "123456", now, -1)).rejects.toThrow(
      "invalid_totp_parameters",
    );
  });
  test("generates and strictly parses bounded secrets", () => {
    const generated = generateTotpSecret();
    expect(generated).toMatch(/^[A-Z2-7]{32}$/);
    expect(parseTotpSecret(generated)).toHaveLength(20);
    for (const invalid of [
      "",
      secret.toLowerCase(),
      `${secret}=`,
      `${secret}!`,
      "A".repeat(104),
      "A".repeat(17),
      `${"A".repeat(16)}B`,
    ]) {
      expect(() => parseTotpSecret(invalid)).toThrow("invalid_totp_secret");
    }
    expect(generateTotpSecret()).not.toBe(generated);
  });
  test("encodes the account in the authenticator URI", () => {
    const uri = new URL(totpUri(secret, "owner+test@example.com"));
    expect(uri.pathname).toBe("/Kataria%20Syntex:owner%2Btest%40example.com");
    expect(uri.searchParams.get("issuer")).toBe("Kataria Syntex");
    expect(uri.searchParams.get("secret")).toBe(secret);
    expect(uri.searchParams.get("period")).toBe("30");
    expect(() => totpUri(secret, " ")).toThrow();
  });
});

describe("TOTP secret encryption", () => {
  test("round trips with random IVs", async () => {
    const first = await encryptTotpSecret(secret, "owner", key);
    const second = await encryptTotpSecret(secret, "owner", key);
    expect(first).not.toBe(second);
    expect(await decryptTotpSecret(first, "owner", key)).toBe(secret);
    expect(await decryptTotpSecret(second, "owner", key)).toBe(secret);
  });
  test("sanitizes authentication and envelope failures", async () => {
    const envelope = await encryptTotpSecret(secret, "owner", key);
    const parts = envelope.split(".");
    const altered = `${parts[0]}.${parts[1]}.${parts[2][0] === "A" ? "B" : "A"}${parts[2].slice(1)}`;
    for (const [input, owner, inputKey] of [
      [altered, "owner", key],
      [envelope, "other", key],
      [envelope, "owner", otherKey],
      [envelope.replace("v1.", "v2."), "owner", key],
      ["v1.bad.bad", "owner", key],
      ["x".repeat(193), "owner", key],
      [envelope, "owner", `${key}=`],
    ] as const) {
      await expect(decryptTotpSecret(input, owner, inputKey)).rejects.toThrow(
        "invalid_totp_envelope",
      );
    }
    await expect(
      encryptTotpSecret(secret, "owner", `${key}=`),
    ).rejects.toThrow();
    await expect(encryptTotpSecret(secret, "owner", "AA")).rejects.toThrow();
  });
});
