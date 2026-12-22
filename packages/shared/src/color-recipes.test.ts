import { describe, expect, test } from "bun:test";
import {
  SWATCH_HEX_REGEX,
  colorRecipeInputSchema,
  colorRecipeLabel,
  compareColorRecipes,
  normalizeSwatchHex,
  sortColorRecipes,
  type ColorRecipeRecord,
} from "./color-recipes";

describe("color recipe input", () => {
  test("requires qualityId and colorId and defaults a blank note and null swatch", () => {
    const parsed = colorRecipeInputSchema.parse({
      qualityId: " quality-1 ",
      colorId: " color-1 ",
    });
    expect(parsed).toEqual({
      qualityId: "quality-1",
      colorId: "color-1",
      note: "",
      swatchHex: null,
    });

    expect(
      colorRecipeInputSchema.safeParse({
        denier: "30D",
        colorId: "color-1",
      }).success,
    ).toBe(false);
    expect(
      colorRecipeInputSchema.safeParse({
        qualityId: "",
        colorId: "color-1",
      }).success,
    ).toBe(false);
    expect(
      colorRecipeInputSchema.safeParse({
        qualityId: "quality-1",
        colorId: "",
      }).success,
    ).toBe(false);
  });

  test("caps the optional note at 1000 characters", () => {
    expect(
      colorRecipeInputSchema.safeParse({
        qualityId: "quality-1",
        colorId: "color-1",
        note: "x".repeat(1000),
      }).success,
    ).toBe(true);
    expect(
      colorRecipeInputSchema.safeParse({
        qualityId: "quality-1",
        colorId: "color-1",
        note: "x".repeat(1001),
      }).success,
    ).toBe(false);
  });

  test("normalizes swatchHex to lowercase and clears blank or null values", () => {
    expect(SWATCH_HEX_REGEX.test("#a1b2c3")).toBe(true);
    expect(SWATCH_HEX_REGEX.test("#A1B2C3")).toBe(false);
    expect(normalizeSwatchHex(" #A1B2C3 ")).toBe("#a1b2c3");
    expect(normalizeSwatchHex("")).toBeNull();
    expect(normalizeSwatchHex("   ")).toBeNull();
    expect(normalizeSwatchHex(null)).toBeNull();

    expect(
      colorRecipeInputSchema.parse({
        qualityId: "quality-1",
        colorId: "color-1",
        swatchHex: " #A1B2C3 ",
      }).swatchHex,
    ).toBe("#a1b2c3");
    expect(
      colorRecipeInputSchema.parse({
        qualityId: "quality-1",
        colorId: "color-1",
        swatchHex: null,
      }).swatchHex,
    ).toBeNull();
    expect(
      colorRecipeInputSchema.parse({
        qualityId: "quality-1",
        colorId: "color-1",
        swatchHex: "",
      }).swatchHex,
    ).toBeNull();
  });

  test("rejects swatchHex values that are not six hex digits", () => {
    for (const swatchHex of [
      "#fff",
      "#12345g",
      "a1b2c3",
      "#a1b2c3ff",
      "red",
      123456,
    ]) {
      expect(
        colorRecipeInputSchema.safeParse({
          qualityId: "quality-1",
          colorId: "color-1",
          swatchHex,
        }).success,
      ).toBe(false);
    }
  });
});

describe("color recipe labels and order", () => {
  const recipe = (
    id: string,
    denier: string,
    colorName: string,
  ): ColorRecipeRecord => ({
    id,
    qualityId: `quality-${id}`,
    denier,
    colorId: `color-${id}`,
    colorName,
    note: "",
    swatchHex: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  test("labels the pair as Denier and Color", () => {
    expect(colorRecipeLabel(recipe("1", "75D", "Black"))).toBe("75D · Black");
  });

  test("sorts by Denier first, then Color", () => {
    const rows = [
      recipe("1", "75D", "Black"),
      recipe("2", "30D", "White"),
      recipe("3", "30D", "Coffee"),
      recipe("4", "100D", "Amber"),
    ];
    expect(sortColorRecipes(rows).map((row) => row.id)).toEqual([
      "3",
      "2",
      "1",
      "4",
    ]);
    expect(sortColorRecipes(rows, "desc").map((row) => row.id)).toEqual([
      "4",
      "1",
      "2",
      "3",
    ]);
    expect(compareColorRecipes(rows[0], rows[1])).toBeGreaterThan(0);
    expect(compareColorRecipes(rows[1], rows[2])).toBeGreaterThan(0);
    expect(compareColorRecipes(rows[2], rows[1])).toBeLessThan(0);
    expect(rows.map((row) => row.id)).toEqual(["1", "2", "3", "4"]);
  });
});
