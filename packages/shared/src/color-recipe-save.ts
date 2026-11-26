import { z } from "zod";
import { masterRecipeSchema } from "./masters";
import { operationIdSchema } from "./packing-challan";

const shadeFields = {
  shadeName: z.string().trim().min(1).max(120),
  shadeCode: z.string().trim().max(40),
  isDark: z.boolean(),
};
export const colorRecipeSaveSchema = z.object({
  colorId: operationIdSchema.nullable(),
  expectedVersion: z.number().int().positive().nullable(),
  expectedShade: z.object(shadeFields).optional(),
  ...shadeFields,
  recipe: masterRecipeSchema,
});
export const colorRecipeDeleteSchema = z.object({
  colorId: operationIdSchema,
  recipeId: operationIdSchema,
  version: z.number().int().positive(),
});
export const removedRecipeSchema = z.object({
  colorId: operationIdSchema,
  shadeName: z.string(),
  recipe: masterRecipeSchema,
});
export type ColorRecipeSave = z.infer<typeof colorRecipeSaveSchema>;
export type ColorRecipeDelete = z.infer<typeof colorRecipeDeleteSchema>;
export type RemovedRecipe = z.infer<typeof removedRecipeSchema>;
