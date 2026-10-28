import { expect, test } from "bun:test";
import { masterInputSchema, type MasterVersion } from "@kataria-syntex/shared";
import { versionRecipes } from "./master-recipes";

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
const history: MasterVersion[] = [
  {
    version: 1,
    kind: "create",
    byName: "Test",
    at: "2026-10-28T00:00:00.000Z",
    data: color,
  },
];

test("client-supplied recipe versions cannot skip the server's sequence", () => {
  const input = {
    ...color,
    recipes: color.recipes.map((recipe) => ({ ...recipe, version: 500 })),
  };
  expect(versionRecipes(input, undefined, [])).toMatchObject({
    recipes: [{ version: 1 }],
  });
  expect(
    versionRecipes(input, { ...color, id: "color-a" }, history),
  ).toMatchObject({ recipes: [{ version: 1 }] });
});

test("changed and restored recipes advance versions even when removed between saves", () => {
  const changed = {
    ...color,
    recipes: color.recipes.map((recipe) => ({
      ...recipe,
      items: [{ name: "Red", gramsPerKg: 20 }],
    })),
  };
  const next = versionRecipes(changed, { ...color, id: "color-a" }, history);
  expect(next).toMatchObject({
    recipes: [{ version: 2, items: [{ gramsPerKg: 20 }] }],
  });
  const versions = [
    { ...history[0], version: 2, data: next },
    ...history,
  ] satisfies MasterVersion[];
  expect(
    versionRecipes(color, { ...color, id: "color-a", recipes: [] }, versions),
  ).toMatchObject({ recipes: [{ version: 3, items: [{ gramsPerKg: 15 }] }] });
  expect(color.recipes[0]?.version).toBe(1);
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
