import { boolean, number as zNumber, object, string, enum as zEnum } from "zod";
import type { infer as ZodInfer } from "zod";
import { TARE_APPLIES_TO } from "./master-normalize";
import { hasAtMostThreeDecimals, weightPrecisionError } from "./weight";

/**
 * A tare item as one challan uses it. The challan keeps its own copy, so a
 * later change in Masters never changes a saved weight.
 */
export const tareItemSnapshotSchema = object({
  id: string().trim().min(1).max(36).toLowerCase(),
  label: string().trim().min(1).max(120),
  weightKg: zNumber()
    .nonnegative("Enter a weight of zero or more.")
    .max(100_000)
    .refine(hasAtMostThreeDecimals, weightPrecisionError()),
  appliesTo: zEnum(TARE_APPLIES_TO).default("cone"),
  /** Typed for this challan alone, not taken from Masters. */
  oneTime: boolean().default(false),
});
export type TareItemSnapshot = ZodInfer<typeof tareItemSnapshotSchema>;
