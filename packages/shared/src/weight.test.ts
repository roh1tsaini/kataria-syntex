import { describe, expect, test } from "bun:test";
import {
  formatKgInput,
  hasAtMostThreeDecimals,
  isTooPreciseWeight,
  parseKg,
  roundKg,
  weightPrecisionError,
} from "./weight";

describe("kilogram weight rules", () => {
  test("rounds to three decimals and never returns negative zero", () => {
    expect(roundKg(1.2345)).toBe(1.235);
    expect(roundKg(1.0004)).toBe(1);
    expect(roundKg(-0.0001)).toBe(0);
    expect(Object.is(roundKg(-0.0001), -0)).toBe(false);
    expect(hasAtMostThreeDecimals(1.234)).toBe(true);
    expect(hasAtMostThreeDecimals(1.2345)).toBe(false);
    expect(hasAtMostThreeDecimals(-0)).toBe(true);
  });

  test("rejects typed weights past three decimal places in kg", () => {
    for (const text of ["1", "1.2", "1.234", "1.2340", " 0.001 ", "", "  "])
      expect(isTooPreciseWeight(text)).toBe(false);
    for (const text of ["1.2345", "0.0001", "1e3", "1.5E-2"])
      expect(isTooPreciseWeight(text)).toBe(true);
    expect(weightPrecisionError()).toBe("Enter up to 3 decimal places (kg).");
  });

  test("parses typed kg text with blank and unreadable text as zero", () => {
    expect(parseKg("2.5")).toBe(2.5);
    expect(parseKg(" 1.2344 ")).toBe(1.234);
    expect(parseKg("")).toBe(0);
    expect(parseKg("   ")).toBe(0);
    expect(parseKg(null)).toBe(0);
    expect(parseKg(undefined)).toBe(0);
    expect(parseKg("abc")).toBe(0);
  });

  test("formats clean kg input text with trailing zeros trimmed", () => {
    expect(formatKgInput(null)).toBe("");
    expect(formatKgInput(undefined)).toBe("");
    expect(formatKgInput(Number.NaN)).toBe("");
    expect(formatKgInput(0)).toBe("0");
    expect(formatKgInput(-0.0001)).toBe("0");
    expect(formatKgInput(1.5)).toBe("1.5");
    expect(formatKgInput(1.234)).toBe("1.234");
    expect(formatKgInput(1.2345)).toBe("1.235");
    expect(formatKgInput(10)).toBe("10");
    expect(formatKgInput(0.042)).toBe("0.042");
  });
});
