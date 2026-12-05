import type {
  MasterInput,
  MasterRecipe,
  MasterRecord,
} from "@kataria-syntex/shared/masters";

/** Versions are assigned by the allocator, never accepted from the client. */
export function recipeContentEqual(a: MasterRecipe, b: MasterRecipe): boolean {
  const { version: av, ...left } = a;
  const { version: bv, ...right } = b;
  void av;
  void bv;
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Shared by the SQL-backed writer and the in-memory demo's durable counters. */
export function versionRecipes(
  input: MasterInput,
  current: MasterRecord | undefined,
  maximums: ReadonlyMap<string, number>,
): MasterInput {
  if (input.kind !== "color") return input;
  const previous = current?.kind === "color" ? current.recipes : [];
  return {
    ...input,
    recipes: input.recipes.map((recipe) => {
      const old = previous.find((item) => item.id === recipe.id);
      if (old && recipeContentEqual(old, recipe))
        return { ...recipe, version: old.version };
      const maximum = Math.max(maximums.get(recipe.id) ?? 0, old?.version ?? 0);
      if (
        !Number.isSafeInteger(maximum) ||
        maximum < 0 ||
        maximum >= 2_147_483_647
      ) {
        throw new RangeError("recipe_version_exhausted");
      }
      return { ...recipe, version: maximum + 1 };
    }),
  };
}
