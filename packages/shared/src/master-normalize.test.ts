import { describe, expect, test } from "bun:test";
import {
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
  formatTareAppliesTo,
  tareItemFormulaKg,
} from "./master-normalize";

describe("tare item formula", () => {
  test("per-cone multiplies cones and per-row counts once", () => {
    expect(tareItemFormulaKg({ weightKg: 0.1, appliesTo: "cone" }, 20)).toBe(2);
    expect(tareItemFormulaKg({ weightKg: 0.1, appliesTo: "row" }, 20)).toBe(
      0.1,
    );
    expect(tareItemFormulaKg({ weightKg: 0.1, appliesTo: "row" }, 0)).toBe(0.1);
    expect(tareItemFormulaKg({ weightKg: 0.1, appliesTo: "row" }, "")).toBe(
      0.1,
    );
    expect(tareItemFormulaKg({ weightKg: 0.1, appliesTo: "cone" }, 0)).toBe(0);
    expect(tareItemFormulaKg({ weightKg: 0.1, appliesTo: "cone" }, "")).toBe(0);
    expect(tareItemFormulaKg({ weightKg: null, appliesTo: "cone" }, 20)).toBe(
      0,
    );
    expect(tareItemFormulaKg({ weightKg: null, appliesTo: "row" }, 20)).toBe(0);
    expect(tareItemFormulaKg({ weightKg: 0.042, appliesTo: "cone" }, 10)).toBe(
      0.42,
    );
  });

  test("formats appliesTo labels", () => {
    expect(TARE_APPLIES_TO).toEqual(["cone", "row"]);
    expect(TARE_APPLIES_TO_LABELS).toEqual({
      cone: "Per cone",
      row: "Per row",
    });
    expect(formatTareAppliesTo("cone")).toBe("Per cone");
    expect(formatTareAppliesTo("row")).toBe("Per row");
  });
});
