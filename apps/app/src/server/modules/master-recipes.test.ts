import { expect, test } from "bun:test";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import { recipeContentEqual } from "./master-recipes";

const color = masterInputSchema.parse({
  kind: "color",
  name: "Maroon",
  recipes: [
    {
      id: "recipe-a",
      yarnName: "Polyester",
      items: [{ name: "Red", gramsPerKg: 15 }],
    },
  ],
});
if (color.kind !== "color") throw new Error("Expected color fixture");
test("recipe identity content ignores a client-supplied version", () => {
  const recipe = color.recipes[0];
  if (!recipe) throw new Error("missing_fixture");
  expect(recipeContentEqual(recipe, { ...recipe, version: 500 })).toBe(true);
});

test("changed recipe quantities are different even when identities match", () => {
  const recipe = color.recipes[0];
  if (!recipe) throw new Error("missing_fixture");
  expect(
    recipeContentEqual(recipe, {
      ...recipe,
      items: [{ name: "Red", gramsPerKg: 20 }],
    }),
  ).toBe(false);
});

test("delivery locations require one default and unique identities", () => {
  const location = {
    id: "location-a",
    name: "Factory",
    address: "Surat",
    isDefault: false,
  };
  expect(
    masterInputSchema.safeParse({
      kind: "party",
      name: "Test",
      locations: [location],
    }).success,
  ).toBe(false);
  expect(
    masterInputSchema.safeParse({
      kind: "party",
      name: "Test",
      locations: [
        { ...location, isDefault: true },
        { ...location, id: "location-b", isDefault: true },
      ],
    }).success,
  ).toBe(false);
  expect(
    masterInputSchema.safeParse({
      kind: "party",
      name: "Test",
      locations: [{ ...location, isDefault: true }, location],
    }).success,
  ).toBe(false);
});

test("name-only records stay valid while invalid detail values are blocked", () => {
  for (const kind of ["company", "party", "color", "quality", "tare_item"])
    expect(masterInputSchema.safeParse({ kind, name: "Test" }).success).toBe(
      true,
    );
  expect(
    masterInputSchema.safeParse({ kind: "company", name: "Test", gstin: "BAD" })
      .success,
  ).toBe(false);
  expect(
    masterInputSchema.safeParse({ kind: "tare_item", name: "Test", grams: -1 })
      .success,
  ).toBe(false);
  expect(
    masterInputSchema.safeParse({
      kind: "party",
      name: "Test",
      jobWorker: { capacityCones: 2.5 },
    }).success,
  ).toBe(false);
});
