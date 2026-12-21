import { describe, expect, test } from "bun:test";
import { detectIdentifier, normalizeEmail } from "./identifier";

describe("login identifier normalization", () => {
  test("autodetects and canonicalizes a mobile number", () => {
    expect(detectIdentifier(" 09876543210 ")).toEqual({
      type: "phone",
      value: "+919876543210",
    });
  });

  test("autodetects an email and lowercases it", () => {
    expect(detectIdentifier(" Person.Name@Example.COM ")).toEqual({
      type: "email",
      value: "person.name@example.com",
    });
    expect(normalizeEmail(" Person.Name@Example.COM ")).toBe(
      "person.name@example.com",
    );
  });

  test("rejects username-like strings and malformed identifiers", () => {
    expect(detectIdentifier("rohit.team_1")).toBeNull();
    expect(detectIdentifier("a9876543210")).toBeNull();
    expect(detectIdentifier("invalid@email")).toBeNull();
    expect(detectIdentifier("9876543210x")).toBeNull();
    expect(detectIdentifier("ab")).toBeNull();
    expect(detectIdentifier("")).toBeNull();
  });
});
