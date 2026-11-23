import { z } from "zod";
import {
  checkRawMeasurements,
  deriveRawNet,
  positiveRawMeasurementKg,
  rawMeasurementKg,
  rawStockKg,
} from "./raw-measurements";

const databaseId = z.string().min(1).max(36);
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

function hasGramPrecision(value: number): boolean {
  const grams = value * 1000;
  return (
    Math.abs(grams - Math.round(grams)) <=
    Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
  );
}

const stockKg = rawStockKg.refine(
  hasGramPrecision,
  "Use no more than three decimal places.",
);
// A source's lifetime movement counter can exceed one entered measurement.
const cumulativeKg = z
  .number()
  .finite()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER / 1000)
  .refine(hasGramPrecision, "Use no more than three decimal places.");

const stockMeasurementsFields = {
  netKg: positiveRawMeasurementKg.nullable(),
  grossKg: positiveRawMeasurementKg.nullable(),
  tareKg: rawMeasurementKg.nullable(),
};

const stockMeasurementsSchema = z
  .object(stockMeasurementsFields)
  .strict()
  .superRefine(checkRawMeasurements);

const correctedStockMeasurementsSchema = stockMeasurementsSchema.superRefine(
  (value, ctx) => {
    if (value.netKg === null && value.grossKg !== null && value.tareKg !== null)
      ctx.addIssue({
        code: "custom",
        path: ["netKg"],
        message: "The corrected net must record gross minus tare.",
      });
  },
);

export const rawStockMeasurementsSchema = correctedStockMeasurementsSchema;

/** A physical observation uses the source revision shown when the form opened. */
export const rawStockPhysicalCheckInputSchema = z
  .object({
    remainingKg: stockKg,
    expectedRevision: revision,
  })
  .strict();
export type RawStockPhysicalCheckInput = z.output<
  typeof rawStockPhysicalCheckInputSchema
>;

/** Correct receipt measurements without replacing the original evidence. */
export const rawStockWeightCorrectionInputSchema = z
  .object({
    ...stockMeasurementsFields,
    reason: z.string().trim().min(1).max(1000),
    expectedRevision: revision,
  })
  .strict()
  .superRefine(checkRawMeasurements)
  .transform(deriveRawNet);
export type RawStockWeightCorrectionInput = z.output<
  typeof rawStockWeightCorrectionInputSchema
>;

const rawStockPhysicalCheckEvidenceSchema = z
  .object({
    kind: z.literal("physical_check"),
    remainingKg: stockKg,
    allocatedKgAtCheck: cumulativeKg,
  })
  .strict();

const rawStockWeightCorrectionEvidenceSchema = z
  .object({
    kind: z.literal("weight_correction"),
    before: stockMeasurementsSchema,
    after: correctedStockMeasurementsSchema,
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

/** Validated JSON stored in the append-only raw stock evidence table. */
const rawStockEvidenceDataSchema = z.discriminatedUnion("kind", [
  rawStockPhysicalCheckEvidenceSchema,
  rawStockWeightCorrectionEvidenceSchema,
]);

const rawStockCheckSnapshotSchema = z
  .object({
    id: databaseId,
    remainingKg: stockKg,
    allocatedKgAtCheck: cumulativeKg,
    stockRevision: revision,
    userId: databaseId,
    at: z.string().min(1).max(24),
  })
  .strict();
export type RawStockCheckSnapshot = z.output<
  typeof rawStockCheckSnapshotSchema
>;

/** One fully validated evidence record, including its separately stored metadata. */
export const rawStockEvidenceRecordSchema = z
  .object({
    id: databaseId,
    batchId: databaseId,
    kind: z.enum(["physical_check", "weight_correction"]),
    stockRevision: revision,
    userId: databaseId,
    at: z.string().min(1).max(24),
    evidence: rawStockEvidenceDataSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind !== value.evidence.kind)
      ctx.addIssue({
        code: "custom",
        path: ["evidence", "kind"],
        message: "Evidence kind must match its record kind.",
      });
  });
export type RawStockEvidenceRecord = z.output<
  typeof rawStockEvidenceRecordSchema
>;

export const rawStockSummarySchema = z
  .object({
    stockRevision: revision,
    receiptKg: stockKg.nullable(),
    allocatedKg: cumulativeKg,
    receiptRemainingKg: z.number().finite().nullable(),
    availableKg: stockKg.nullable(),
    requiresCheck: z.boolean(),
    allMaterialMoved: z.boolean(),
    latestCheck: rawStockCheckSnapshotSchema.nullable(),
    differenceKg: z.number().finite().nullable(),
  })
  .strict();
export type RawStockSummary = z.output<typeof rawStockSummarySchema>;

export type ResolveRawStockSummaryInput = {
  stockRevision: number;
  receiptKg: number | null;
  allocatedKg: number;
  allMaterialMoved: boolean;
  quantityReviewRequired: boolean;
  latestCheck: RawStockCheckSnapshot | null;
};

function toGrams(kg: number): number {
  return Math.round(kg * 1000);
}

function fromGrams(grams: number): number {
  return grams / 1000;
}

/**
 * Resolve usable stock separately from the receipt's paper balance. All
 * arithmetic is rounded to integer grams so physical checks cannot refill
 * stock through floating-point drift or later receipt edits.
 */
export function resolveRawStockSummary(
  input: ResolveRawStockSummaryInput,
): RawStockSummary {
  const receiptGrams =
    input.receiptKg === null ? null : toGrams(input.receiptKg);
  const allocatedGrams = toGrams(input.allocatedKg);
  const receiptRemainingGrams =
    receiptGrams === null ? null : receiptGrams - allocatedGrams;
  const parsedCheck =
    input.latestCheck === null
      ? null
      : rawStockCheckSnapshotSchema.safeParse(input.latestCheck);
  const latestCheck =
    parsedCheck?.success &&
    parsedCheck.data.stockRevision <= input.stockRevision
      ? parsedCheck.data
      : null;
  const suppliedButInvalidCheck =
    input.latestCheck !== null && latestCheck === null;

  let availableGrams: number | null = null;
  let requiresCheck = false;
  let validCheckRemainderGrams: number | null = null;

  if (suppliedButInvalidCheck || allocatedGrams < 0) {
    availableGrams = 0;
    requiresCheck = true;
  } else if (latestCheck !== null) {
    const allocationDeltaGrams =
      allocatedGrams - toGrams(latestCheck.allocatedKgAtCheck);
    const checkGrams = toGrams(latestCheck.remainingKg);
    const checkIsCurrentForReview =
      latestCheck.stockRevision === input.stockRevision;

    if (
      allocationDeltaGrams < 0 ||
      allocationDeltaGrams > checkGrams ||
      (input.quantityReviewRequired && !checkIsCurrentForReview)
    ) {
      availableGrams = 0;
      requiresCheck = true;
    } else {
      validCheckRemainderGrams = checkGrams - allocationDeltaGrams;
      availableGrams = validCheckRemainderGrams;
    }
  } else if (input.quantityReviewRequired) {
    availableGrams = 0;
    requiresCheck = true;
  } else if (receiptGrams === null) {
    availableGrams = null;
  } else if (receiptRemainingGrams !== null && receiptRemainingGrams < 0) {
    availableGrams = 0;
    requiresCheck = true;
  } else {
    availableGrams = receiptRemainingGrams;
  }

  if (input.allMaterialMoved) availableGrams = 0;

  const differenceGrams =
    receiptRemainingGrams !== null && validCheckRemainderGrams !== null
      ? (input.allMaterialMoved ? 0 : validCheckRemainderGrams) -
        receiptRemainingGrams
      : null;

  return rawStockSummarySchema.parse({
    stockRevision: input.stockRevision,
    receiptKg: input.receiptKg,
    allocatedKg: input.allocatedKg,
    receiptRemainingKg:
      receiptRemainingGrams === null ? null : fromGrams(receiptRemainingGrams),
    availableKg: availableGrams === null ? null : fromGrams(availableGrams),
    requiresCheck,
    allMaterialMoved: input.allMaterialMoved,
    latestCheck,
    differenceKg: differenceGrams === null ? null : fromGrams(differenceGrams),
  });
}
