import { object, string } from "zod";
import type { infer as ZodInfer } from "zod";

/** Duplicate blocking ignores case and surrounding spaces on the denier text. */
export function colorRecipeDenierKey(denier: string): string {
  return denier.trim().toLowerCase();
}

/** A color recipe names one denier and one active color master. */
export const colorRecipeInputSchema = object({
  denier: string().trim().min(1).max(60),
  colorId: string().trim().min(1).max(36),
  note: string().trim().max(1000).optional().default(""),
});
export type ColorRecipeInput = ZodInfer<typeof colorRecipeInputSchema>;

export type ColorRecipeRecord = {
  id: string;
  denier: string;
  colorId: string;
  colorName: string;
  note: string;
  createdAt: string;
  updatedAt: string;
};
