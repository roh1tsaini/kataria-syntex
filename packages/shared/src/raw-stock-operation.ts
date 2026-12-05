import {
  RAW_STOCK_CHECK_OPERATION_SCOPE,
  RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
} from "./raw-stock-operation-core";
export * from "./raw-stock-operation-core";
import {
  array,
  discriminatedUnion,
  iso,
  literal,
  number,
  strictObject,
  string,
  enum as zEnum,
  record as zRecord,
} from "zod";
import type { infer as ZodInfer } from "zod";
import { rawEntryKindSchema, rawEntrySchema } from "./raw-material";
import {
  rawStockEvidenceRecordSchema,
  rawStockSummarySchema,
  rawStockMeasurementsSchema,
} from "./raw-stock";

export const rawStockActionResultSchema = strictObject({
  entryId: string().min(1).max(64),
  stock: rawStockSummarySchema,
  record: rawStockEvidenceRecordSchema,
}).superRefine((value, ctx) => {
  if (value.record.stockRevision !== value.stock.stockRevision)
    ctx.addIssue({
      code: "custom",
      path: ["stock", "stockRevision"],
      message: "Evidence and source revisions must agree.",
    });
  const evidence = value.record.evidence;
  if (
    evidence.kind === "physical_check" &&
    (value.stock.latestCheck?.id !== value.record.id ||
      value.stock.availableKg !== evidence.remainingKg)
  )
    ctx.addIssue({
      code: "custom",
      path: ["record"],
      message: "The result must contain the saved physical observation.",
    });
  if (
    evidence.kind === "weight_correction" &&
    value.stock.receiptKg !== evidence.after.netKg
  )
    ctx.addIssue({
      code: "custom",
      path: ["stock", "receiptKg"],
      message: "The result must contain the corrected receipt weight.",
    });
});
export type RawStockActionResult = ZodInfer<typeof rawStockActionResultSchema>;

export const rawStockEvidencePageSchema = strictObject({
  stock: rawStockSummarySchema,
  measurements: rawStockMeasurementsSchema,
  records: array(
    strictObject({
      record: rawStockEvidenceRecordSchema,
      byName: string().nullable(),
    }),
  ).max(50),
  nextRevision: number().int().positive().nullable(),
}).superRefine((value, ctx) => {
  if (value.measurements.netKg !== value.stock.receiptKg)
    ctx.addIssue({
      code: "custom",
      path: ["measurements", "netKg"],
      message: "Receipt measurements and summary must agree.",
    });
});
export type RawStockEvidencePage = ZodInfer<typeof rawStockEvidencePageSchema>;

export const rawStockRegisterSchema = strictObject({
  entries: array(rawEntrySchema),
  stock: zRecord(string(), rawStockSummarySchema),
}).superRefine((value, ctx) => {
  for (const entry of value.entries) {
    const summary = value.stock[entry.id];
    if (!summary || summary.receiptKg !== entry.netKg)
      ctx.addIssue({
        code: "custom",
        path: ["stock", entry.id],
        message: "Receipt and stock summary must agree.",
      });
  }
});
export type RawStockRegister = ZodInfer<typeof rawStockRegisterSchema>;

export const rawStockActionLookupSchema = discriminatedUnion("status", [
  strictObject({ status: literal("unknown") }),
  strictObject({
    status: literal("committed"),
    scope: zEnum([
      RAW_STOCK_CHECK_OPERATION_SCOPE,
      RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
    ]),
    createdAt: string(),
    result: rawStockActionResultSchema,
  }),
]);

export const rawQualityStockSourceSchema = strictObject({
  entryId: string().min(1).max(64),
  entryKind: rawEntryKindSchema,
  date: iso.date(),
  lotNo: string().max(40).nullable(),
  supplierName: string().max(200).nullable(),
  challanNo: string().max(60).nullable(),
  doNo: string().max(60).nullable(),
  invoiceNo: string().max(60).nullable(),
  stock: rawStockSummarySchema,
});

export const rawQualityStockGroupSchema = strictObject({
  denier: string().max(60).nullable(),
  ownerId: string().min(1).max(64),
  ownerType: zEnum(["company", "party"]),
  ownerName: string().min(1).max(200),
  receiptCount: number().int().nonnegative(),
  openingCount: number().int().nonnegative(),
  knownReceiptKg: number().nonnegative(),
  allocatedKg: number().nonnegative(),
  availableKg: number().nonnegative(),
  paperRemainingKg: number(),
  differenceKg: number(),
  unweighedCount: number().int().nonnegative(),
  checkRequiredCount: number().int().nonnegative(),
  sources: array(rawQualityStockSourceSchema),
});

export const rawQualityStockReportSchema = strictObject({
  groups: array(rawQualityStockGroupSchema),
});
export type RawQualityStockReport = ZodInfer<
  typeof rawQualityStockReportSchema
>;
