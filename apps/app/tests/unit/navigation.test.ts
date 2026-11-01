import { describe, expect, test } from "bun:test";
import { parseQrScanId, safeNextPath } from "@kataria-syntex/shared";

describe("sign-in destinations", () => {
  test.each([
    null,
    "",
    "https://evil.invalid",
    "//evil.invalid",
    "/\\evil.invalid",
    "/\t/evil.invalid",
    "/\n/evil.invalid",
  ])("rejects an external or ambiguous destination: %j", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });
  test.each([
    "/",
    "/raw-material?entry=receipt-1",
    "/settings?section=security",
    "/login/scan/request-123#approve",
  ])("preserves an internal destination: %s", (input) => {
    expect(safeNextPath(input)).toBe(input);
  });
});

describe("QR camera input", () => {
  test.each([
    "request-123",
    "https://app.example.invalid/login/scan/request-123?source=camera",
  ])("accepts a request id: %s", (input) => {
    expect(parseQrScanId(input)).toBe("request-123");
  });
  test.each([
    "",
    "short",
    "x".repeat(65),
    "https://app.example.invalid/login/scan/%ZZ",
    "https://app.example.invalid/login/scan/1234%2F5678",
    "https://app.example.invalid/login/scan/1234%0A5678",
    "not an id at all",
  ])("rejects invalid camera input without crashing: %s", (input) => {
    expect(parseQrScanId(input)).toBeNull();
  });
});
