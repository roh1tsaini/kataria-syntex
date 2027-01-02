import { queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import type {
  ColorRecipeInput,
  ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";

export function colorRecipesKey(account: string | null) {
  return ["color-recipes", account] as const;
}

function listColorRecipes(signal?: AbortSignal) {
  return api<{ items: ColorRecipeRecord[] }>("/color-recipes", { signal });
}

/** One recipe as it is saved now, or undefined once it is deleted. */
export async function readColorRecipe(id: string) {
  return (await listColorRecipes()).items.find((item) => item.id === id);
}

export function createColorRecipe(input: ColorRecipeInput) {
  return api<{ item: ColorRecipeRecord }>("/color-recipes", {
    method: "POST",
    body: input,
  });
}

export function updateColorRecipe(id: string, input: ColorRecipeInput) {
  return api<{ item: ColorRecipeRecord }>(
    `/color-recipes/${encodeURIComponent(id)}`,
    { method: "PUT", body: input },
  );
}

export function deleteColorRecipe(id: string) {
  return api<void>(`/color-recipes/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/**
 * Account-scoped list query shared by the Color recipes register, recipe view
 * and Color / Denier master views so all three read one cache entry.
 */
export function colorRecipesQueryOptions(account: string | null) {
  return queryOptions({
    queryKey: colorRecipesKey(account),
    queryFn: async ({ signal }) => (await listColorRecipes(signal)).items,
  });
}
