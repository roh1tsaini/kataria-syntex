import { expect, test } from "bun:test";
import {
  formatReceiptWeight,
  formatReceiptCounts,
  summarizeReceiptWeights,
} from "./receipt-weights";

test("receipt totals keep unknown measurements separate and sum recorded grams", () => {
  expect(
    summarizeReceiptWeights([{ netKg: 0.1 }, { netKg: null }, { netKg: 0.2 }]),
  ).toEqual({ knownKg: 0.3, unweighedCount: 1 });
  expect(summarizeReceiptWeights([{ netKg: null }, { netKg: null }])).toEqual({
    knownKg: 0,
    unweighedCount: 2,
  });
  expect(summarizeReceiptWeights([])).toEqual({
    knownKg: 0,
    unweighedCount: 0,
  });
  expect(formatReceiptWeight(null)).toBe("Weight unknown");
  expect(formatReceiptWeight(12.345)).toBe("12.345 kg");
  expect(formatReceiptCounts({ bags: 0, cones: 12 })).toBe("0 bags · 12 cones");
  expect(formatReceiptCounts({ bags: null, cones: null })).toBe("");
});
