import { describe, expect, test } from "bun:test";
import {
  csvEscapeCell,
  normalizeReconciliationQualityKey,
  reconciliationQualityLabel,
} from "./worker-reconciliation-core";

describe("csvEscapeCell", () => {
  test("prefixes text that starts with a formula character", () => {
    expect(csvEscapeCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(csvEscapeCell("+91 93758")).toBe("'+91 93758");
    expect(csvEscapeCell("-HYPERLINK(x)")).toBe("'-HYPERLINK(x)");
    expect(csvEscapeCell("@import")).toBe("'@import");
    expect(csvEscapeCell("\t=cmd")).toBe("'\t=cmd");
  });

  test("leaves genuine numbers and booleans untouched", () => {
    expect(csvEscapeCell(-12.5)).toBe("-12.5");
    expect(csvEscapeCell(0)).toBe("0");
    expect(csvEscapeCell(true)).toBe("true");
    expect(csvEscapeCell("12.5")).toBe("12.5");
  });

  test("still applies RFC 4180 quoting after the prefix", () => {
    expect(csvEscapeCell('=a"b')).toBe(`"'=a""b"`);
    expect(csvEscapeCell("a,b")).toBe(`"a,b"`);
    expect(csvEscapeCell(null)).toBe("");
    expect(csvEscapeCell(undefined)).toBe("");
    expect(csvEscapeCell("plain")).toBe("plain");
  });
});

describe("normalizeReconciliationQualityKey", () => {
  test("folds case and collapses whitespace", () => {
    expect(normalizeReconciliationQualityKey("300DS")).toBe(
      normalizeReconciliationQualityKey("300ds"),
    );
    expect(normalizeReconciliationQualityKey("  300   DS ")).toBe("300 ds");
    expect(normalizeReconciliationQualityKey("")).toBe("Unspecified");
    expect(normalizeReconciliationQualityKey(null)).toBe("Unspecified");
    expect(normalizeReconciliationQualityKey("UNSPECIFIED")).toBe(
      "Unspecified",
    );
  });

  test("the label keeps the clean original spelling", () => {
    expect(reconciliationQualityLabel("  300   DS ")).toBe("300 DS");
    expect(reconciliationQualityLabel("")).toBe("Unspecified");
  });
});
