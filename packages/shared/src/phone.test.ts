import { describe, expect, test } from "bun:test";
import {
  formatPhone,
  groupDigits,
  nationalDigits,
  phoneSearchTerm,
  PHONE_COUNTRIES,
  phoneCountry,
  readPhone,
  samePhone,
  toPhone,
} from "./phone";

describe("phone helpers", () => {
  test("nationalDigits strips +91, 12-digit 91, leading 0 and non-digits", () => {
    expect(nationalDigits("")).toBe("");
    expect(nationalDigits("abc")).toBe("");
    expect(nationalDigits("+91 98765 43210")).toBe("9876543210");
    expect(nationalDigits("  +91-98765-43210")).toBe("9876543210");
    expect(nationalDigits("+91 09876543210")).toBe("9876543210");
    expect(nationalDigits("09876543210")).toBe("9876543210");
    expect(nationalDigits("0")).toBe("");
    expect(nationalDigits("919876543210")).toBe("9876543210");
    expect(nationalDigits("91987654321099")).toBe("9876543210");
    // While typing a 91-prefixed number, 11 digits wait for the 12th.
    expect(nationalDigits("9198765432")).toBe("9198765432");
    expect(nationalDigits("91987654321")).toBe("91987654321");
    expect(nationalDigits("919876543210")).toBe("9876543210");
    // Every other input is cut at 10 digits.
    expect(nationalDigits("987654321099")).toBe("9876543210");
    expect(nationalDigits("98765a43210b")).toBe("9876543210");
    // Stored +91 value with leading zeros stays intact.
    expect(readPhone("+910000000000").digits).toBe("0000000000");
  });

  test("toPhone reads a number without a country code as Indian", () => {
    expect(toPhone("9876543210")).toBe("+919876543210");
    expect(toPhone("98765 43210")).toBe("+919876543210");
    expect(toPhone("09876543210")).toBe("+919876543210");
    expect(toPhone("919876543210")).toBe("+919876543210");
    expect(toPhone("+91 98765 43210")).toBe("+919876543210");
    expect(toPhone("+91-98765-43210")).toBe("+919876543210");
    // Landlines are accepted for companies and parties.
    expect(toPhone("0261-2345678")).toBe("+912612345678");
    expect(toPhone("2612345678")).toBe("+912612345678");

    expect(toPhone("")).toBeNull();
    expect(toPhone("98765")).toBeNull();
    expect(toPhone("91987654321")).toBeNull();
    expect(toPhone("98765432101")).toBeNull();
    expect(toPhone("123456789012")).toBeNull();
    expect(toPhone("+91 09876543210")).toBe("+919876543210");
    expect(toPhone("+91 98765")).toBeNull();
    expect(toPhone("call-me")).toBeNull();
    expect(toPhone("9876543210x")).toBeNull();
  });

  test("formatPhone formats +91 and bare 10-digit numbers and leaves others trimmed", () => {
    expect(formatPhone("+919876543210")).toBe("+91 98765 43210");
    expect(formatPhone("+91 98765 43210")).toBe("+91 98765 43210");
    expect(formatPhone("+91 9876543210")).toBe("+91 98765 43210");
    expect(formatPhone("9876543210")).toBe("+91 98765 43210");
    expect(formatPhone("98140 00000")).toBe("+91 98140 00000");
    expect(formatPhone("  +919876543210  ")).toBe("+91 98765 43210");

    expect(formatPhone("")).toBe("");
    expect(formatPhone("   ")).toBe("");
    expect(formatPhone("98765")).toBe("98765");
    expect(formatPhone("09876543210")).toBe("09876543210");
    expect(formatPhone("+1 555 123 4567")).toBe("+1 555 123 4567");
    expect(formatPhone("  call-me  ")).toBe("call-me");
    expect(formatPhone("24ABCDE1234F1Z5")).toBe("24ABCDE1234F1Z5");
  });

  test("samePhone compares normalized values", () => {
    expect(samePhone("+919876543210", "9876543210")).toBe(true);
    expect(samePhone("+91 98765 43210", "09876543210")).toBe(true);
    expect(samePhone("", null)).toBe(true);
    expect(samePhone("9876543210", "9876543211")).toBe(false);
    expect(samePhone("9876543210", null)).toBe(false);
  });

  test("phoneSearchTerm normalizes phone queries and ignores non-phone text", () => {
    expect(phoneSearchTerm("98765")).toBe("98765");
    expect(phoneSearchTerm("9876543210")).toBe("9876543210");
    expect(phoneSearchTerm("+91 98765 43210")).toBe("9876543210");
    expect(phoneSearchTerm("09876543210")).toBe("9876543210");
    expect(phoneSearchTerm("919876543210")).toBe("9876543210");
    expect(phoneSearchTerm("98")).toBeNull();
    expect(phoneSearchTerm("---")).toBeNull();
    expect(phoneSearchTerm("ORD-1")).toBeNull();
    expect(phoneSearchTerm("150/48")).toBeNull();
    expect(phoneSearchTerm("surat")).toBeNull();
    expect(phoneSearchTerm("1.5")).toBeNull();
  });

  test("keeps another country's number and spaces it that country's way", () => {
    expect(toPhone("+44 07911 123456")).toBe("+447911123456");
    expect(formatPhone("+447911123456")).toBe("+44 7911 123456");
    expect(toPhone("+971 50 123 4567")).toBe("+971501234567");
    expect(formatPhone("+971501234567")).toBe("+971 50 123 4567");
    expect(formatPhone("+8613812345678")).toBe("+86 138 1234 5678");
    expect(toPhone("+1 555 123")).toBeNull();
    expect(toPhone("+999 123 4567")).toBeNull();
    expect(phoneSearchTerm("+44 7911 123456")).toBe("7911123456");
  });

  test("tells countries on one calling code apart by their first digits", () => {
    expect(readPhone("+12125550123").country.iso).toBe("US");
    expect(readPhone("+14165550123").country.iso).toBe("CA");
    expect(readPhone("+12425550123").country.iso).toBe("BS");
    expect(readPhone("+77012345678").country.iso).toBe("KZ");
    expect(readPhone("+79123456789").country.iso).toBe("RU");
    expect(readPhone("+390612345678").digits).toBe("0612345678");
  });

  test("groups a half-typed number and drops the home-only leading digit", () => {
    const uk = phoneCountry("GB");
    expect(groupDigits("7911", uk)).toBe("7911");
    expect(groupDigits("79111", uk)).toBe("7911 1");
    expect(groupDigits("", uk)).toBe("");
    expect(nationalDigits("07911 123456", uk)).toBe("7911123456");
    expect(nationalDigits("8 912 345-67-89", phoneCountry("RU"))).toBe(
      "9123456789",
    );
  });

  test("lists every country once with a usable rule", () => {
    expect(PHONE_COUNTRIES.length).toBe(245);
    expect(new Set(PHONE_COUNTRIES.map((item) => item.iso)).size).toBe(245);
    for (const item of PHONE_COUNTRIES) {
      expect(item.min).toBeGreaterThan(0);
      expect(item.max).toBeGreaterThanOrEqual(item.min);
      expect(item.groups.every((size) => size > 0)).toBe(true);
      // The longest number and its code still fit where phones are saved.
      expect(item.code.length + item.max + 1).toBeLessThanOrEqual(20);
    }
  });
});
