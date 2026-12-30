import { describe, expect, test } from "bun:test";
import {
  formatPhone,
  INDIA_CODE,
  nationalDigits,
  phoneSearchTerm,
  samePhone,
  toIndianPhone,
} from "./phone";

describe("Indian phone helpers", () => {
  test("exports +91 as the country code", () => {
    expect(INDIA_CODE).toBe("+91");
  });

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
    expect(nationalDigits("+910000000000")).toBe("0000000000");
  });

  test("toIndianPhone accepts Indian numbers only and returns +91XXXXXXXXXX", () => {
    expect(toIndianPhone("9876543210")).toBe("+919876543210");
    expect(toIndianPhone("98765 43210")).toBe("+919876543210");
    expect(toIndianPhone("09876543210")).toBe("+919876543210");
    expect(toIndianPhone("919876543210")).toBe("+919876543210");
    expect(toIndianPhone("+91 98765 43210")).toBe("+919876543210");
    expect(toIndianPhone("+91-98765-43210")).toBe("+919876543210");
    // Landlines are accepted for companies and parties.
    expect(toIndianPhone("0261-2345678")).toBe("+912612345678");
    expect(toIndianPhone("2612345678")).toBe("+912612345678");

    expect(toIndianPhone("")).toBeNull();
    expect(toIndianPhone("98765")).toBeNull();
    expect(toIndianPhone("91987654321")).toBeNull();
    expect(toIndianPhone("98765432101")).toBeNull();
    expect(toIndianPhone("123456789012")).toBeNull();
    expect(toIndianPhone("+1 555 123 4567")).toBeNull();
    expect(toIndianPhone("+447700900077")).toBeNull();
    expect(toIndianPhone("+91 09876543210")).toBeNull();
    expect(toIndianPhone("call-me")).toBeNull();
    expect(toIndianPhone("9876543210x")).toBeNull();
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
});
