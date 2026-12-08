import {
  array,
  boolean,
  iso,
  literal,
  number,
  strictObject,
  string,
  union,
  enum as zEnum,
} from "zod";
import type { output as ZodOutput } from "zod";
import {
  PVC_LEDGER_DIRECTIONS,
  PVC_OPENING_YEAR_PATTERN,
  PVC_TUBE_ENTRY_OPERATION_SCOPE,
  PVC_TUBE_ITEM_OPERATION_SCOPE,
  hasAtMostThreeDecimals,
  pvcFinancialYear,
} from "./pvc-tubes-core";
export * from "./pvc-tubes-core";

const id = string().trim().min(1).max(36).toLowerCase();
const text = (max: number) =>
  string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const count = number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const storedCount = count.max(2_147_483_647);
const optionalCount = storedCount.nullish().transform((value) => value ?? null);
const positiveKg = number()
  .finite()
  .min(0.001)
  .max(100_000_000)
  .refine(hasAtMostThreeDecimals, "Use no more than three decimal places.");
const openingKg = number()
  .finite()
  .min(0)
  .max(100_000_000)
  .refine(hasAtMostThreeDecimals, "Use no more than three decimal places.");

/** Supplier and tube size identify one stocked tube, so both are required. */
export const pvcTubeItemInputSchema = strictObject({
  supplierId: id,
  size: string()
    .trim()
    .min(1)
    .max(40)
    // One tube per supplier and size: `57 X 170` cannot become a second row.
    .transform((value) => value.replace(/\s*[x×]\s*/gi, "x").toLowerCase())
    .pipe(string().max(40)),
  piecesPerBag: count.min(1).max(1_000_000),
  lossPercent: number()
    .finite()
    .min(0)
    .max(100)
    .refine(
      (value) => value === Math.round(value * 100) / 100,
      "Use no more than two decimal places.",
    ),
  openingKg,
  openingYear: string()
    .trim()
    .regex(PVC_OPENING_YEAR_PATTERN)
    .refine(
      (value) =>
        Number(value.slice(5)) === (Number(value.slice(0, 4)) + 1) % 100,
    ),
}).strict();
export type PvcTubeItemInput = ZodOutput<typeof pvcTubeItemInputSchema>;

const entryFields = {
  direction: zEnum(PVC_LEDGER_DIRECTIONS),
  date: iso.date(),
  challanNo: text(40),
  bags: optionalCount,
  pieces: optionalCount,
  kg: positiveKg,
};

/**
 * An outward row carries the allowance its item had when it was saved, so
 * changing the percentage later never rewrites an old row.
 */
export const pvcTubeEntryInputSchema = strictObject({
  itemId: id,
  ...entryFields,
}).superRefine((value, context) => {
  if (value.direction !== "in") return;
  if (value.pieces === null || value.pieces === 0)
    context.addIssue({
      code: "custom",
      path: ["pieces"],
      message: "Record inward pieces so the weight per tube is known.",
    });
});
export type PvcTubeEntryInput = ZodOutput<typeof pvcTubeEntryInputSchema>;

const entrySchema = strictObject({
  id,
  itemId: id,
  direction: zEnum(PVC_LEDGER_DIRECTIONS),
  date: iso.date(),
  challanNo: string().max(40).nullable(),
  bags: storedCount.nullable(),
  pieces: storedCount.nullable(),
  kg: number(),
  allowanceKg: number(),
  lossPercent: number(),
  createdAt: iso.datetime(),
  updatedAt: iso.datetime(),
});

const totalsSchema = strictObject({
  inKg: number(),
  inBags: count,
  inPieces: count,
  outKg: number(),
  allowanceKg: number(),
  netOutKg: number(),
  returnKg: number(),
  openingKg: number(),
  balanceKg: number(),
  weightPerPieceKg: number().nullable(),
});

const itemSchema = strictObject({
  id,
  supplierId: id,
  supplierName: string().min(1).max(120),
  size: string().min(1).max(40),
  piecesPerBag: count,
  lossPercent: number(),
  openingKg: number(),
  openingYear: string(),
  createdAt: iso.datetime(),
  updatedAt: iso.datetime(),
  totals: totalsSchema,
});

/** Item save returns the stored item with its recalculated figures. */
export const pvcTubeItemSaveSchema = strictObject({ item: itemSchema });
export type PvcTubeItemSave = ZodOutput<typeof pvcTubeItemSaveSchema>;

/** A saved ledger row returns with its item so the totals stay in one place. */
export const pvcTubeEntrySaveSchema = strictObject({
  item: itemSchema,
  entry: entrySchema,
});
export type PvcTubeEntrySave = ZodOutput<typeof pvcTubeEntrySaveSchema>;

export const pvcTubeItemsSchema = strictObject({
  items: array(itemSchema),
});
export type PvcTubeItemsResponse = ZodOutput<typeof pvcTubeItemsSchema>;

const ledgerRowSchema = entrySchema.extend({ balanceKg: number() });

export const pvcTubeLedgerSchema = strictObject({
  item: itemSchema,
  rows: array(ledgerRowSchema),
});
export type PvcTubeLedgerResponse = ZodOutput<typeof pvcTubeLedgerSchema>;

/** Keyset position in ledger order (date, createdAt, id), newest first. */
export const pvcTubeLedgerCursorSchema = strictObject({
  beforeDate: iso.date(),
  beforeCreatedAt: iso.datetime().optional(),
  beforeId: id,
});
export type PvcTubeLedgerCursorResponse = ZodOutput<
  typeof pvcTubeLedgerCursorSchema
>;

/** One 50-row ledger page with the cursor for the next older page. */
export const pvcTubeLedgerPageSchema = strictObject({
  item: itemSchema,
  rows: array(ledgerRowSchema),
  hasMore: boolean(),
  nextCursor: pvcTubeLedgerCursorSchema.nullable(),
});
export type PvcTubeLedgerPageResponse = ZodOutput<
  typeof pvcTubeLedgerPageSchema
>;

/**
 * Receipt lookup for one tube-create operation: still unknown, proven not
 * saved, or committed with the saved result under its scope.
 */
export const pvcTubeOperationLookupSchema = union([
  strictObject({ status: literal("unknown") }),
  strictObject({
    status: literal("not_saved"),
    id,
    createdAt: iso.datetime(),
  }),
  strictObject({
    status: literal("committed"),
    scope: literal(PVC_TUBE_ITEM_OPERATION_SCOPE),
    createdAt: iso.datetime(),
    result: pvcTubeItemSaveSchema,
  }),
  strictObject({
    status: literal("committed"),
    scope: literal(PVC_TUBE_ENTRY_OPERATION_SCOPE),
    createdAt: iso.datetime(),
    result: pvcTubeEntrySaveSchema,
  }),
]);
export type PvcTubeOperationLookup = ZodOutput<
  typeof pvcTubeOperationLookupSchema
>;

/** The opening year offered by a fresh item form. */
export const pvcDefaultOpeningYear = (): string => pvcFinancialYear();
