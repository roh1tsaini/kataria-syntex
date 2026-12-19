import { object, string } from "zod";
import type { infer as ZodInfer } from "zod";
import { MASTER_NAME_MAX_LENGTH } from "./master-normalize";

/** A standalone color recipe: one color name, kept beside the color masters. */
export const colorRecipeInputSchema = object({
  colorName: string()
    .trim()
    .min(1, "Enter a color name.")
    .max(MASTER_NAME_MAX_LENGTH),
});
export type ColorRecipeInput = ZodInfer<typeof colorRecipeInputSchema>;

export type ColorRecipeRecord = {
  id: string;
  colorName: string;
  createdAt: string;
  updatedAt: string;
};
