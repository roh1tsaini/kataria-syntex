import { z } from "zod";
import {
  PVC_LEDGER_DIRECTIONS,
  PVC_OPENING_YEAR_PATTERN,
  hasAtMostThreeDecimals,
  pvcFinancialYear,
} from "./pvc-tubes-core";
export * from "./pvc-tubes-core";

const id = z.string().trim().min(1).max(36).toLowerCase();
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const storedCount = count.max(2_147_483_647);
const optionalCount = storedCount.nullish().transform((value) => value ?? null);
const positiveKg = z
  .number()
  .finite()
  .min(0.001)
  .max(100_000_000)
  .refine(hasAtMostThreeDecimals, "Use no more than three decimal places.");
const openingKg = z
  .number()
  .finite()
  .min(0)
  .max(100_000_000)
  .refine(hasAtMostThreeDecimals, "Use no more than three decimal places.");

/** Supplier and tube size identify one stocked tube, so both are required. */
export const pvcTubeItemInputSchema = z
  .strictObject({
    supplierId: id,
    size: z
      .string()
      .trim()
      .min(1)
      .max(40)
      // One tube per supplier and size: `57 X 170` cannot become a second row.
      .transform((value) => value.replace(/\s*[x×]\s*/gi, "x").toLowerCase())
      .pipe(z.string().max(40)),
    piecesPerBag: count.min(1).max(1_000_000),
    lossPercent: z
      .number()
      .finite()
      .min(0)
      .max(100)
      .refine(
        (value) => value === Math.round(value * 100) / 100,
        "Use no more than two decimal places.",
      ),
    openingKg,
    openingYear: z
      .string()
      .trim()
      .regex(PVC_OPENING_YEAR_PATTERN)
      .refine(
        (value) =>
          Number(value.slice(5)) === (Number(value.slice(0, 4)) + 1) % 100,
      ),
  })
  .strict();
export type PvcTubeItemInput = z.output<typeof pvcTubeItemInputSchema>;

const entryFields = {
  direction: z.enum(PVC_LEDGER_DIRECTIONS),
  date: z.iso.date(),
  challanNo: text(40),
  bags: optionalCount,
  pieces: optionalCount,
  kg: positiveKg,
};

/**
 * An outward row carries the allowance its item had when it was saved, so
 * changing the percentage later never rewrites an old row.
 */
export const pvcTubeEntryInputSchema = z
  .strictObject({ itemId: id, ...entryFields })
  .superRefine((value, context) => {
    if (value.direction !== "in") return;
    if (value.pieces === null || value.pieces === 0)
      context.addIssue({
        code: "custom",
        path: ["pieces"],
        message: "Record inward pieces so the weight per tube is known.",
      });
  });
export type PvcTubeEntryInput = z.output<typeof pvcTubeEntryInputSchema>;

const entrySchema = z.strictObject({
  id,
  itemId: id,
  direction: z.enum(PVC_LEDGER_DIRECTIONS),
  date: z.iso.date(),
  challanNo: z.string().max(40).nullable(),
  bags: storedCount.nullable(),
  pieces: storedCount.nullable(),
  kg: z.number(),
  allowanceKg: z.number(),
  lossPercent: z.number(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const totalsSchema = z.strictObject({
  inKg: z.number(),
  inBags: count,
  inPieces: count,
  outKg: z.number(),
  allowanceKg: z.number(),
  netOutKg: z.number(),
  returnKg: z.number(),
  openingKg: z.number(),
  balanceKg: z.number(),
  weightPerPieceKg: z.number().nullable(),
});

const itemSchema = z.strictObject({
  id,
  supplierId: id,
  supplierName: z.string().min(1).max(120),
  size: z.string().min(1).max(40),
  piecesPerBag: count,
  lossPercent: z.number(),
  openingKg: z.number(),
  openingYear: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  totals: totalsSchema,
});

/** Item save returns the stored item with its recalculated figures. */
export const pvcTubeItemSaveSchema = z.strictObject({ item: itemSchema });
export type PvcTubeItemSave = z.output<typeof pvcTubeItemSaveSchema>;

/** A saved ledger row returns with its item so the totals stay in one place. */
export const pvcTubeEntrySaveSchema = z.strictObject({
  item: itemSchema,
  entry: entrySchema,
});
export type PvcTubeEntrySave = z.output<typeof pvcTubeEntrySaveSchema>;

export const pvcTubeItemsSchema = z.strictObject({
  items: z.array(itemSchema),
});
export type PvcTubeItemsResponse = z.output<typeof pvcTubeItemsSchema>;

export const pvcTubeLedgerSchema = z.strictObject({
  item: itemSchema,
  rows: z.array(entrySchema.extend({ balanceKg: z.number() })),
});
export type PvcTubeLedgerResponse = z.output<typeof pvcTubeLedgerSchema>;

/** The opening year offered by a fresh item form. */
export const pvcDefaultOpeningYear = (): string => pvcFinancialYear();
