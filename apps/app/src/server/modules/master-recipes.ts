import type {
  MasterInput,
  MasterRecord,
  MasterVersion,
  MasterRecipe,
} from "@kataria-syntex/shared";

const recipeContent = ({ version, ...recipe }: MasterRecipe) => {
  void version;
  return JSON.stringify(recipe);
};

export function versionRecipes(
  input: MasterInput,
  current: MasterRecord | undefined,
  versions: MasterVersion[],
): MasterInput {
  if (input.kind !== "color") return input;
  return {
    ...input,
    recipes: input.recipes.map((recipe) => {
      const previous =
        current?.kind === "color"
          ? current.recipes.find((row) => row.id === recipe.id)
          : undefined;
      if (previous && recipeContent(previous) === recipeContent(recipe))
        return { ...recipe, version: previous.version };
      const numbers = versions.flatMap((row) =>
        row.data.kind === "color"
          ? row.data.recipes
              .filter((item) => item.id === recipe.id)
              .map((item) => item.version)
          : [],
      );
      return {
        ...recipe,
        version: Math.max(0, ...numbers, previous?.version ?? 0) + 1,
      };
    }),
  };
}
