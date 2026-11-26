import { describe, expect, test } from "bun:test";
import {
  convertDoseText,
  doseTextFromGramsPerKg,
  formatDoseText,
  gramsPerKgFromDoseText,
} from "./recipe-dose";

describe("recipe doses", () => {
  test("percent on weight is a tenth of grams per kg", () => {
    expect(doseTextFromGramsPerKg(5, "percent")).toBe("0.500");
    expect(doseTextFromGramsPerKg(2, "percent")).toBe("0.200");
    expect(doseTextFromGramsPerKg(12.5, "percent")).toBe("1.250");
    expect(doseTextFromGramsPerKg(0.35, "percent")).toBe("0.035");
    expect(doseTextFromGramsPerKg(5, "grams_per_kg")).toBe("5");
    expect(gramsPerKgFromDoseText("0.500", "percent")).toBe(5);
    expect(gramsPerKgFromDoseText("0.035", "percent")).toBe(0.35);
    expect(gramsPerKgFromDoseText("4.75", "grams_per_kg")).toBe(4.75);
  });

  test("the dye-house card form 0.000.500 reads as 0.500 percent", () => {
    expect(gramsPerKgFromDoseText("0.000.500", "percent")).toBe(5);
    expect(gramsPerKgFromDoseText("0.001.200", "percent")).toBe(12);
    expect(formatDoseText("0.000.500", "percent")).toBe("0.500");
  });

  test("switching units shifts the decimal point without float noise", () => {
    expect(convertDoseText("0.035", "percent", "grams_per_kg")).toBe("0.35");
    expect(convertDoseText("0.35", "grams_per_kg", "percent")).toBe("0.035");
    expect(convertDoseText("5", "grams_per_kg", "percent")).toBe("0.500");
    expect(convertDoseText(".5", "percent", "grams_per_kg")).toBe("5");
    expect(convertDoseText("120", "grams_per_kg", "percent")).toBe("12.000");
    expect(convertDoseText("", "percent", "grams_per_kg")).toBe("");
    expect(convertDoseText("abc", "percent", "grams_per_kg")).toBe("abc");
  });

  test("stored grams per kg round-trip through percent exactly", () => {
    for (const grams of [
      0.01, 0.07, 0.1, 0.25, 0.35, 0.5, 1, 1.23, 2.5, 5, 7.77, 10, 12.5, 33.3,
      99.99, 120, 0.0005, 0.123456,
    ]) {
      const percent = doseTextFromGramsPerKg(grams, "percent");
      expect(gramsPerKgFromDoseText(percent, "percent")).toBe(grams);
      const back = convertDoseText(percent, "percent", "grams_per_kg");
      expect(gramsPerKgFromDoseText(back, "grams_per_kg")).toBe(grams);
    }
  });

  test("blank and unreadable text", () => {
    expect(gramsPerKgFromDoseText("  ", "percent")).toBeNull();
    expect(gramsPerKgFromDoseText("1..x", "percent")).toBeNaN();
    expect(gramsPerKgFromDoseText("-1", "percent")).toBeNaN();
    expect(doseTextFromGramsPerKg(1e-7, "percent")).toBe("0.00000001");
  });
});
