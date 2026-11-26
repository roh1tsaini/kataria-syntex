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

export type RawQualityStockSourceInput = {
  entryId: string;
  entryKind: "receipt" | "opening_stock";
  date: string;
  lotNo: string | null;
  supplierName: string | null;
  challanNo: string | null;
  doNo: string | null;
  invoiceNo: string | null;
  denier: string | null;
  ownerId: string;
  ownerType: "company" | "party";
  ownerName: string;
  stock: RawStockSummary;
};

export type RawQualityStockGroup = {
  denier: string | null;
  ownerId: string;
  ownerType: "company" | "party";
  ownerName: string;
  receiptCount: number;
  openingCount: number;
  knownReceiptKg: number;
  allocatedKg: number;
  availableKg: number;
  paperRemainingKg: number;
  differenceKg: number;
  unweighedCount: number;
  checkRequiredCount: number;
  sources: Array<
    Omit<
      RawQualityStockSourceInput,
      "denier" | "ownerId" | "ownerType" | "ownerName"
    >
  >;
};

const qualityCollator = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

/**
 * Group raw stock by denier/quality and owner using integer grams so monthly
 * stock checks surface unweighed stock, pending checks and check differences.
 */
export function buildRawQualityStockGroups(
  rows: readonly RawQualityStockSourceInput[],
): RawQualityStockGroup[] {
  const buckets = new Map<
    string,
    {
      denier: string | null;
      ownerId: string;
      ownerType: "company" | "party";
      ownerName: string;
      receiptCount: number;
      openingCount: number;
      knownReceiptGrams: number;
      allocatedGrams: number;
      availableGrams: number;
      paperRemainingGrams: number;
      differenceGrams: number;
      unweighedCount: number;
      checkRequiredCount: number;
      sources: RawQualityStockGroup["sources"];
    }
  >();

  for (const row of rows) {
    const key = `${row.denier ?? ""}\0${row.ownerId}`;
    let group = buckets.get(key);
    if (!group) {
      group = {
        denier: row.denier,
        ownerId: row.ownerId,
        ownerType: row.ownerType,
        ownerName: row.ownerName,
        receiptCount: 0,
        openingCount: 0,
        knownReceiptGrams: 0,
        allocatedGrams: 0,
        availableGrams: 0,
        paperRemainingGrams: 0,
        differenceGrams: 0,
        unweighedCount: 0,
        checkRequiredCount: 0,
        sources: [],
      };
      buckets.set(key, group);
    }
    group.receiptCount += 1;
    if (row.entryKind === "opening_stock") group.openingCount += 1;
    if (row.stock.receiptKg !== null) {
      group.knownReceiptGrams += toGrams(row.stock.receiptKg);
    }
    group.allocatedGrams += toGrams(row.stock.allocatedKg);
    if (row.stock.availableKg !== null) {
      group.availableGrams += toGrams(row.stock.availableKg);
    } else if (!row.stock.allMaterialMoved && !row.stock.requiresCheck) {
      group.unweighedCount += 1;
    }
    if (row.stock.receiptRemainingKg !== null) {
      group.paperRemainingGrams += toGrams(row.stock.receiptRemainingKg);
    }
    if (row.stock.differenceKg !== null) {
      group.differenceGrams += toGrams(row.stock.differenceKg);
    }
    if (row.stock.requiresCheck) {
      group.checkRequiredCount += 1;
    }
    const isActiveSource =
      row.stock.requiresCheck ||
      (row.stock.differenceKg !== null && row.stock.differenceKg !== 0) ||
      (!row.stock.allMaterialMoved &&
        (row.stock.availableKg === null || row.stock.availableKg > 0));
    if (isActiveSource) {
      group.sources.push({
        entryId: row.entryId,
        entryKind: row.entryKind,
        date: row.date,
        lotNo: row.lotNo,
        supplierName: row.supplierName,
        challanNo: row.challanNo,
        doNo: row.doNo,
        invoiceNo: row.invoiceNo,
        stock: row.stock,
      });
    }
  }

  return [...buckets.values()]
    .map((group) => ({
      denier: group.denier,
      ownerId: group.ownerId,
      ownerType: group.ownerType,
      ownerName: group.ownerName,
      receiptCount: group.receiptCount,
      openingCount: group.openingCount,
      knownReceiptKg: fromGrams(group.knownReceiptGrams),
      allocatedKg: fromGrams(group.allocatedGrams),
      availableKg: fromGrams(group.availableGrams),
      paperRemainingKg: fromGrams(group.paperRemainingGrams),
      differenceKg: fromGrams(group.differenceGrams),
      unweighedCount: group.unweighedCount,
      checkRequiredCount: group.checkRequiredCount,
      sources: group.sources.sort((a, b) => b.date.localeCompare(a.date)),
    }))
    .sort((a, b) => {
      const aAttention = Number(
        a.checkRequiredCount > 0 || a.differenceKg !== 0,
      );
      const bAttention = Number(
        b.checkRequiredCount > 0 || b.differenceKg !== 0,
      );
      if (aAttention !== bAttention) return bAttention - aAttention;
      if ((a.denier === null) !== (b.denier === null))
        return a.denier === null ? 1 : -1;
      const denierCmp = qualityCollator.compare(a.denier ?? "", b.denier ?? "");
      if (denierCmp !== 0) return denierCmp;
      return qualityCollator.compare(a.ownerName, b.ownerName);
    });
}
