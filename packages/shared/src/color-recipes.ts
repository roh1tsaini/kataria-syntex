import { object, string } from "zod";
import type { infer as ZodInfer } from "zod";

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
