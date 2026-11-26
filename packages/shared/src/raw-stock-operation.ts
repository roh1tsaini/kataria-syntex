import {
  RAW_STOCK_CHECK_OPERATION_SCOPE,
  RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
} from "./raw-stock-operation-core";
export * from "./raw-stock-operation-core";
import { z } from "zod";
import { rawEntryKindSchema, rawEntrySchema } from "./raw-material";
import {
  rawStockEvidenceRecordSchema,
  rawStockSummarySchema,
  rawStockMeasurementsSchema,
} from "./raw-stock";

export const rawStockActionResultSchema = z
  .strictObject({
    entryId: z.string().min(1).max(64),
    stock: rawStockSummarySchema,
    record: rawStockEvidenceRecordSchema,
  })
  .superRefine((value, ctx) => {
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
export type RawStockActionResult = z.infer<typeof rawStockActionResultSchema>;

export const rawStockEvidencePageSchema = z
  .strictObject({
    stock: rawStockSummarySchema,
    measurements: rawStockMeasurementsSchema,
    records: z
      .array(
        z.strictObject({
          record: rawStockEvidenceRecordSchema,
          byName: z.string().nullable(),
        }),
      )
      .max(50),
    nextRevision: z.number().int().positive().nullable(),
  })
  .superRefine((value, ctx) => {
    if (value.measurements.netKg !== value.stock.receiptKg)
      ctx.addIssue({
        code: "custom",
        path: ["measurements", "netKg"],
        message: "Receipt measurements and summary must agree.",
      });
  });
export type RawStockEvidencePage = z.infer<typeof rawStockEvidencePageSchema>;

export const rawStockRegisterSchema = z
  .strictObject({
    entries: z.array(rawEntrySchema),
    stock: z.record(z.string(), rawStockSummarySchema),
  })
  .superRefine((value, ctx) => {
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
export type RawStockRegister = z.infer<typeof rawStockRegisterSchema>;

export const rawStockActionLookupSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("unknown") }),
  z.strictObject({
    status: z.literal("committed"),
    scope: z.enum([
      RAW_STOCK_CHECK_OPERATION_SCOPE,
      RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
    ]),
    createdAt: z.string(),
    result: rawStockActionResultSchema,
  }),
]);

export const rawQualityStockSourceSchema = z.strictObject({
  entryId: z.string().min(1).max(64),
  entryKind: rawEntryKindSchema,
  date: z.iso.date(),
  lotNo: z.string().max(40).nullable(),
  supplierName: z.string().max(200).nullable(),
  challanNo: z.string().max(60).nullable(),
  doNo: z.string().max(60).nullable(),
  invoiceNo: z.string().max(60).nullable(),
  stock: rawStockSummarySchema,
});

export const rawQualityStockGroupSchema = z.strictObject({
  denier: z.string().max(60).nullable(),
  ownerId: z.string().min(1).max(64),
  ownerType: z.enum(["company", "party"]),
  ownerName: z.string().min(1).max(200),
  receiptCount: z.number().int().nonnegative(),
  openingCount: z.number().int().nonnegative(),
  knownReceiptKg: z.number().nonnegative(),
  allocatedKg: z.number().nonnegative(),
  availableKg: z.number().nonnegative(),
  paperRemainingKg: z.number(),
  differenceKg: z.number(),
  unweighedCount: z.number().int().nonnegative(),
  checkRequiredCount: z.number().int().nonnegative(),
  sources: z.array(rawQualityStockSourceSchema),
});

export const rawQualityStockReportSchema = z.strictObject({
  groups: z.array(rawQualityStockGroupSchema),
});
export type RawQualityStockReport = z.infer<typeof rawQualityStockReportSchema>;
