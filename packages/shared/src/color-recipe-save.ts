import { boolean, number, object, string } from "zod";
import type { infer as ZodInfer } from "zod";
import { masterRecipeSchema } from "./masters";
import { operationIdSchema } from "./packing-challan";

const shadeFields = {
  shadeName: string().trim().min(1).max(120),
  shadeCode: string().trim().max(40),
  isDark: boolean(),
};
export const colorRecipeSaveSchema = object({
  colorId: operationIdSchema.nullable(),
  expectedVersion: number().int().positive().nullable(),
  expectedShade: object(shadeFields).optional(),
  ...shadeFields,
  recipe: masterRecipeSchema,
});
export const colorRecipeDeleteSchema = object({
  colorId: operationIdSchema,
  recipeId: operationIdSchema,
  version: number().int().positive(),
});
export const removedRecipeSchema = object({
  colorId: operationIdSchema,
  shadeName: string(),
  recipe: masterRecipeSchema,
});
export type ColorRecipeSave = ZodInfer<typeof colorRecipeSaveSchema>;
export type ColorRecipeDelete = ZodInfer<typeof colorRecipeDeleteSchema>;
export type RemovedRecipe = ZodInfer<typeof removedRecipeSchema>;
