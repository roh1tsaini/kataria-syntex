import { object, string } from "zod";
import type { infer as ZodInfer } from "zod";

/** Six-digit lowercase hex color used by the yarn swatch strip. */
export const SWATCH_HEX_REGEX = /^#[0-9a-f]{6}$/;

/**
 * Trims and lowercases a swatch hex value. A blank string clears to null.
 * Validate a non-null result with SWATCH_HEX_REGEX.
 */
export function normalizeSwatchHex(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  const normalized = value.trim().toLowerCase();
  return normalized === "" ? null : normalized;
}

const swatchHexInputSchema = string()
  .nullable()
  .optional()
  .transform((value) => normalizeSwatchHex(value))
  .refine(
    (value) => value === null || SWATCH_HEX_REGEX.test(value),
    "Enter a hex color like #a1b2c3",
  )
  .default(null);

/**
 * A color recipe links one Denier / quality master and one active color
 * master. The Denier is stored by id; reads join its live name into `denier`.
 */
export const colorRecipeInputSchema = object({
  qualityId: string().trim().min(1).max(36),
  colorId: string().trim().min(1).max(36),
  note: string().trim().max(1000).optional().default(""),
  swatchHex: swatchHexInputSchema,
});
export type ColorRecipeInput = ZodInfer<typeof colorRecipeInputSchema>;

export type ColorRecipeRecord = {
  id: string;
  qualityId: string;
  /** Live-joined Denier / quality master name. */
  denier: string;
  colorId: string;
  colorName: string;
  note: string;
  /** Null when the recipe has no yarn swatch color saved. */
  swatchHex: string | null;
  createdAt: string;
  updatedAt: string;
};

const colorRecipeCollator = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

/** The one-line recipe label used in menus and dialogs: "Denier · Color". */
export function colorRecipeLabel(
  record: Pick<ColorRecipeRecord, "denier" | "colorName">,
): string {
  return `${record.denier} · ${record.colorName}`;
}

/** Register order: Denier first, then Color. */
export function compareColorRecipes(
  a: Pick<ColorRecipeRecord, "denier" | "colorName"> & { id?: string },
  b: Pick<ColorRecipeRecord, "denier" | "colorName"> & { id?: string },
): number {
  return (
    colorRecipeCollator.compare(a.denier, b.denier) ||
    colorRecipeCollator.compare(a.colorName, b.colorName) ||
    colorRecipeCollator.compare(a.id ?? "", b.id ?? "")
  );
}

/** Returns a new list sorted by Denier, then Color. */
export function sortColorRecipes<
  T extends Pick<ColorRecipeRecord, "denier" | "colorName"> & { id?: string },
>(records: readonly T[], direction: "asc" | "desc" = "asc"): T[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...records].sort(
    (a, b) =>
      sign *
        (colorRecipeCollator.compare(a.denier, b.denier) ||
          colorRecipeCollator.compare(a.colorName, b.colorName)) ||
      colorRecipeCollator.compare(a.id ?? "", b.id ?? ""),
  );
}
