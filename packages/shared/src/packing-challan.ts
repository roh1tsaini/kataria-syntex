import { z } from "zod";
import {
  CHALLAN_SERIES,
  challanRowWeights,
  packingBoxWeights,
  type ChallanSummary,
  type PackingSummary,
} from "./packing-challan-core";

export const operationIdSchema = z.string().trim().min(1).max(36).toLowerCase();
const id = operationIdSchema;
const text = (max: number) => z.string().trim().max(max);
const quantity = (max: number, whole = false) =>
  text(24).refine((value) => {
    if (!value) return true;
    const pattern = whole ? /^\d+$/ : /^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/;
    if (!pattern.test(value)) return false;
    const number = Number(value);
    return (
      Number.isFinite(number) &&
      number <= max &&
      (!whole || Number.isSafeInteger(number))
    );
  });
const count = quantity(1_000_000, true);
const weight = quantity(100_000_000);

const box = z.object({
  key: id,
  boxNo: text(32),
  unit: z.enum(["kg", "g"]),
  gross: weight,
  cones: count.refine((value) => value !== ""),
  manualLess: z.boolean(),
  less: weight,
  isReject: z.boolean(),
  rejectNote: text(160),
});

const packing = z.object({
  companyId: id,
  sourceBatchId: id,
  date: z.iso.date(),
  lotNo: text(40),
  colorId: id.nullable(),
  colorLabel: text(120),
  denier: text(60),
  customerId: id.nullable().default(null),
  customerName: text(120).default(""),
  tubeTareId: id.nullable(),
  tubeTareLabel: text(120),
  tubeGrams: z.number().nonnegative().max(1_000_000),
  boxTareId: id.nullable(),
  boxTareLabel: text(120),
  boxGrams: z.number().nonnegative().max(1_000_000),
  remarks: text(1000),
  boxes: z.array(box).min(1).max(100),
});

export const packingFieldsSchema = packing.refine(
  (value) =>
    new Set(value.boxes.map((row) => row.key)).size === value.boxes.length &&
    value.boxes.every(
      (row) =>
        (!row.manualLess || Boolean(row.less)) &&
        packingBoxWeights(row, value.tubeGrams, value.boxGrams).netKg > 0,
    ),
);
export type PackingFields = z.infer<typeof packing>;

const item = z.object({
  key: id,
  sourceBatchId: id.nullable(),
  boxNo: text(32),
  lotNo: text(60),
  denier: text(60),
  colorId: id.nullable(),
  colorLabel: text(120),
  bags: count,
  cones: count,
  grossKg: weight,
  lessKg: weight,
});

export const challanSeriesSchema = text(16)
  .min(1)
  .regex(/^[A-Za-z0-9/-]+$/)
  .toUpperCase();

const challan = z.object({
  companyId: id,
  challanType: z.enum(["delivery", "job_send", "return", "custom"]),
  seriesCode: challanSeriesSchema,
  customHeading: text(120),
  date: z.iso.date(),
  partyId: id,
  partyName: text(120).min(1),
  deliveryLocationId: id.nullable(),
  deliveryLocationLabel: text(1000),
  consigneePartyId: id.nullable().default(null),
  consigneeName: text(120).default(""),
  consigneeAddress: text(1000).default(""),
  throughPartyId: id.nullable().default(null),
  through: text(120).default(""),
  ppRrMrNo: text(60).default(""),
  lrNo: text(60).default(""),
  vehicleNo: text(32),
  driver: text(120),
  ewayBillNo: text(40),
  brokerId: id.nullable().default(null),
  broker: text(120).default(""),
  buyersOrderNo: text(60).default(""),
  invoiceNo: text(60).default(""),
  hsnCode: text(16),
  remarks: text(1000),
  rows: z.array(item).min(1).max(100),
});

export const challanFieldsSchema = challan.refine((value) => {
  if (value.challanType === "custom") {
    if (
      !value.customHeading ||
      value.seriesCode === "JW1" ||
      Object.entries(CHALLAN_SERIES).some(
        ([kind, code]) => kind !== "custom" && code === value.seriesCode,
      )
    )
      return false;
  } else if (value.seriesCode !== CHALLAN_SERIES[value.challanType]) {
    return false;
  }
  return (
    new Set(value.rows.map((row) => row.key)).size === value.rows.length &&
    value.rows.every(
      (row) =>
        (value.challanType === "delivery"
          ? row.sourceBatchId !== null
          : row.sourceBatchId === null &&
            Boolean(row.lotNo || row.boxNo) &&
            Boolean(row.denier)) && challanRowWeights(row).netKg > 0,
    )
  );
});
export type ChallanFields = z.infer<typeof challan>;

const revision = z.number().int().positive().max(2_147_483_647);
const save = {
  revision: revision.nullable(),
  reason: text(1000).default(""),
};
export const packingSaveSchema = z.object({
  ...save,
  fields: packingFieldsSchema,
});
export const challanSaveSchema = z.object({
  ...save,
  fields: challanFieldsSchema,
});
export const operationDeleteSchema = z.object({ revision });
export const operationRequestResultSchema = z.object({ id });
export const operationSaveStatusSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("committed"),
    result: operationRequestResultSchema,
  }),
  z.object({ status: z.literal("not_saved") }),
  z.object({ status: z.literal("unknown") }),
]);

const record = {
  id,
  revision,
  updatedAt: z.iso.datetime(),
  totalCones: z.number(),
  totalGrossKg: z.number(),
  totalLessKg: z.number(),
  totalNetKg: z.number(),
};

export const packingRecordSchema = packing.extend({
  ...record,
  financialYear: text(16).default(""),
  boxes: z.array(box.extend({ batchId: id })),
  totalBoxes: z.number(),
  rejectBoxes: z.number(),
});

export const challanRecordSchema = challan.extend({
  ...record,
  challanNo: text(32).min(1),
  financialYear: text(16).default(""),
  reason: text(1000),
  totalRows: z.number(),
  totalBags: z.number(),
});

export const challanSeriesSettingInputSchema = z.object({
  series: challanSeriesSchema.refine(
    (value) => value !== "JW1" && value !== "BOX",
  ),
  resetOnFinancialYear: z.boolean(),
});

export const challanSeriesSettingsSaveSchema = z.object({
  companyId: id,
  settings: z
    .array(challanSeriesSettingInputSchema)
    .max(50)
    .refine(
      (rows) => new Set(rows.map((row) => row.series)).size === rows.length,
    ),
});

export type ChallanSeriesSettingsSave = z.infer<
  typeof challanSeriesSettingsSaveSchema
>;

export const challanSeriesSettingSchema = z.object({
  series: challanSeriesSchema,
  challanType: z.enum(["delivery", "job_send", "return", "custom"]),
  label: text(120),
  resetOnFinancialYear: z.boolean(),
  financialYear: text(16),
  nextNumber: text(32),
});

export const challanNextNumberSchema = z.object({
  challanNo: text(32).min(1),
  financialYear: text(16),
  resetOnFinancialYear: z.boolean(),
});

export const operationCursorSchema = z.strictObject({
  scope: z.string().min(1).max(128),
  id,
  date: z.iso.date(),
  value: z.union([z.string().max(250), z.number(), z.null()]).optional(),
});

export const packingRegisterCriteriaSchema = z.object({
  company: id,
  q: text(1000).optional(),
  first: z.iso.date().optional(),
  last: z.iso.date().optional(),
  rejectOnly: z
    .enum(["1", "true", "0", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  sort: z.enum(["date", "lotNo", "netKg"]).default("date"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});

export const challanRegisterCriteriaSchema = z.object({
  company: id,
  q: text(1000).optional(),
  first: z.iso.date().optional(),
  last: z.iso.date().optional(),
  challanType: z.enum(["delivery", "job_send", "return", "custom"]).optional(),
  sort: z.enum(["date", "challanNo", "partyName", "netKg"]).default("date"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});

export type PackingRecord = z.infer<typeof packingRecordSchema>;
export type ChallanRecord = z.infer<typeof challanRecordSchema>;
export type PackingSave = z.infer<typeof packingSaveSchema>;
export type ChallanSave = z.infer<typeof challanSaveSchema>;
export type OperationRecords = {
  packing: PackingRecord;
  challan: ChallanRecord;
};
export type OperationSummaries = {
  packing: PackingSummary;
  challan: ChallanSummary;
};
