import {
  array,
  boolean,
  discriminatedUnion,
  iso,
  literal,
  object,
  strictObject,
  string,
  union,
  enum as zEnum,
  null as zNull,
  number as zNumber,
} from "zod";
import type { infer as ZodInfer } from "zod";
import { TARE_APPLIES_TO } from "./master-normalize";
import {
  CHALLAN_SERIES,
  JOB_WORK_SERIES,
  MAX_OPERATION_NUMBER_LENGTH,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  challanRowWeights,
} from "./challan-core";
import type { ChallanType } from "./challan-core";
import { isReservedSeriesCode } from "./flow-core";
import {
  jobWorkLotInputSchema,
  type JobWorkFields,
  type JobWorkRecord,
} from "./job-work-flow";
import { hasAtMostThreeDecimals, weightPrecisionError } from "./weight";

export { formatKgInput, tareBreakdown } from "./challan-core";
export {
  formatTareAppliesTo,
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
  type TareAppliesTo,
} from "./master-normalize";

export const operationIdSchema = string().trim().min(1).max(36).toLowerCase();
const id = operationIdSchema;
const text = (max: number) => string().trim().max(max);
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

export const tareItemSnapshotSchema = object({
  id,
  label: text(120).min(1),
  weightKg: zNumber()
    .nonnegative("Enter a weight of zero or more.")
    .max(100_000)
    .refine(hasAtMostThreeDecimals, weightPrecisionError()),
  appliesTo: zEnum(TARE_APPLIES_TO).default("cone"),
});
export type TareItemSnapshot = ZodInfer<typeof tareItemSnapshotSchema>;

const challanItem = object({
  key: id,
  boxNo: text(32),
  lotNo: text(60),
  denier: text(60),
  colorId: id.nullable(),
  colorLabel: text(120),
  bags: count,
  cones: count,
  grossKg: weight,
  baseTareKg: weight.default(""),
  lessKg: weight.nullable().default(null),
  orderId: id.nullable().default(null),
  orderLineId: id.nullable().default(null),
  lotId: id.nullable().default(null),
  /** Optional client grouping key so blank-lot boxes share one auto LOT. */
  lotKey: text(36).nullable().optional(),
});

export const challanSeriesSchema = text(16)
  .min(1)
  .regex(/^[A-Za-z0-9/-]+$/)
  .toUpperCase();

const challan = object({
  companyId: id,
  challanType: zEnum(["delivery", "custom"]),
  seriesCode: challanSeriesSchema,
  customHeading: text(120),
  date: iso.date(),
  partyId: id,
  partyName: text(120).min(1),
  deliveryLocationId: id.nullable(),
  deliveryLocationLabel: text(1000),
  tareItems: array(tareItemSnapshotSchema).max(50).default([]),
  remarks: text(1000),
  rows: array(challanItem).min(1).max(100),
});

export const challanFieldsSchema = challan.refine((value) => {
  if (isReservedSeriesCode(value.seriesCode)) return false;
  if (value.challanType === "custom") {
    if (
      !value.customHeading ||
      value.rows.some(
        (row) =>
          row.orderId !== null ||
          row.orderLineId !== null ||
          row.lotId !== null,
      ) ||
      Object.values(JOB_WORK_SERIES).some(
        (code) => code === value.seriesCode,
      ) ||
      Object.entries(CHALLAN_SERIES).some(
        ([kind, code]) => kind !== "custom" && code === value.seriesCode,
      )
    )
      return false;
  } else if (
    value.seriesCode !== CHALLAN_SERIES[value.challanType] &&
    (Object.values(CHALLAN_SERIES).some((code) => code === value.seriesCode) ||
      Object.values(JOB_WORK_SERIES).some((code) => code === value.seriesCode))
  ) {
    // A delivery challan takes its own built-in code or a custom series code,
    // never a reserved code another sequence owns.
    return false;
  }
  return (
    new Set(value.rows.map((row) => row.key)).size === value.rows.length &&
    value.rows.every(
      (row) =>
        Boolean(row.denier) &&
        challanRowWeights(row, value.tareItems).netKg > 0,
    )
  );
});
export type ChallanFields = ZodInfer<typeof challan>;

const revision = zNumber().int().positive().max(2_147_483_647);
const save = {
  revision: revision.nullable(),
  reason: text(1000).default(""),
};
export const challanSaveSchema = object({
  ...save,
  draftId: id.nullable().optional(),
  finishLineIds: array(id).max(100).optional().default([]),
  fields: challanFieldsSchema,
});
export const operationDeleteSchema = object({ revision });
export const operationRequestResultSchema = object({ id });
export const operationSaveStatusSchema = discriminatedUnion("status", [
  object({
    status: literal("committed"),
    result: operationRequestResultSchema,
  }),
  object({ status: literal("not_saved") }),
  object({ status: literal("unknown") }),
]);

const record = {
  id,
  revision,
  updatedAt: iso.datetime(),
  totalCones: zNumber(),
  totalGrossKg: zNumber(),
  totalLessKg: zNumber(),
  totalNetKg: zNumber(),
};

export const challanRecordSchema = challan.extend({
  ...record,
  challanNo: text(MAX_OPERATION_NUMBER_LENGTH).min(1),
  financialYear: text(16).default(""),
  reason: text(1000),
  finishLineIds: array(id).max(100).default([]),
  totalRows: zNumber(),
  totalBags: zNumber(),
});

const optionalText = (max: number) => string().trim().max(max).default("");

const BUILT_IN_SERIES_TYPES: ReadonlyMap<string, ChallanType> = new Map([
  [CHALLAN_SERIES.delivery, "delivery"],
  [CHALLAN_SERIES.custom, "custom"],
  [JOB_WORK_SERIES.send, "custom"],
]);

export const challanSeriesSettingInputSchema = object({
  // JW1 is the job-work series and keeps its own settings.
  series: challanSeriesSchema,
  resetOnFinancialYear: boolean(),
  label: optionalText(80),
  challanType: zEnum(["delivery", "custom"]).optional(),
  terms: optionalText(4000),
  prefix: string().trim().max(MAX_SERIES_PREFIX_LENGTH).optional(),
  suffix: optionalText(MAX_SERIES_SUFFIX_LENGTH),
}).superRefine((value, ctx) => {
  if (isReservedSeriesCode(value.series)) {
    ctx.addIssue({
      code: "custom",
      path: ["series"],
      message: "That code is reserved for internal numbering.",
    });
  }
  const builtIn = BUILT_IN_SERIES_TYPES.get(value.series);
  if (builtIn === undefined) return;
  // A built-in series keeps its own type and label; its terms, prefix, suffix
  // and yearly-reset flag stay editable.
  if (value.challanType !== undefined && value.challanType !== builtIn) {
    ctx.addIssue({
      code: "custom",
      path: ["challanType"],
      message: "A built-in series keeps its own challan type.",
    });
  }
  if (value.label) {
    ctx.addIssue({
      code: "custom",
      path: ["label"],
      message: "A built-in series keeps its own label.",
    });
  }
});

export const challanSeriesSettingsSaveSchema = object({
  companyId: id,
  settings: array(challanSeriesSettingInputSchema)
    .max(50)
    .refine(
      (rows) => new Set(rows.map((row) => row.series)).size === rows.length,
    ),
});

export type ChallanSeriesSettingsSave = ZodInfer<
  typeof challanSeriesSettingsSaveSchema
>;

export const operationCursorSchema = strictObject({
  scope: string().min(1).max(128),
  id,
  date: iso.date(),
  value: union([string().max(250), zNumber(), zNull()]).optional(),
});

export const challanRegisterCriteriaSchema = object({
  company: id,
  q: text(1000).optional(),
  first: iso.date().optional(),
  last: iso.date().optional(),
  challanType: zEnum(["delivery", "custom"]).optional(),
  sort: zEnum(["date", "challanNo", "partyName", "netKg"]).default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
});

export type ChallanRecord = ZodInfer<typeof challanRecordSchema>;
export type ChallanSave = ZodInfer<typeof challanSaveSchema>;
export type OperationRecords = {
  challan: ChallanRecord;
  job_work: JobWorkRecord;
};

export const CHALLAN_DRAFT_TYPES = ["delivery", "custom", "job_work"] as const;

const draftText = (max: number) => string().trim().max(max).default("");
const draftNullableId = string()
  .trim()
  .max(36)
  .nullable()
  .optional()
  .transform((value) => (value ? value.toLowerCase() : null));

const draftRow = object({
  key: string().trim().max(36).default(""),
  boxNo: draftText(32),
  lotNo: draftText(60),
  denier: draftText(60),
  colorId: draftNullableId,
  colorLabel: draftText(120),
  bags: draftText(24),
  cones: draftText(24),
  grossKg: draftText(24),
  baseTareKg: draftText(24),
  lessKg: string().trim().max(24).nullable().default(null),
  orderId: draftNullableId.default(null),
  orderLineId: draftNullableId.default(null),
  lotId: draftNullableId.default(null),
  lotKey: string().trim().max(36).nullable().optional(),
});

export const challanDraftFieldsSchema = object({
  companyId: id.optional(),
  challanType: zEnum(CHALLAN_DRAFT_TYPES).default("delivery"),
  seriesCode: draftText(16),
  customHeading: draftText(120),
  date: draftText(24),
  partyId: draftNullableId,
  partyName: draftText(120),
  deliveryLocationId: draftNullableId,
  deliveryLocationLabel: draftText(1000),
  tareItems: array(tareItemSnapshotSchema).max(50).default([]),
  remarks: draftText(1000),
  jobWorkerId: draftNullableId,
  jobWorkerName: draftText(120),
  makeChallan: boolean().default(true),
  lots: array(jobWorkLotInputSchema).max(50).default([]),
  rows: array(draftRow).max(100).default([]),
});
export type ChallanDraftFields = ZodInfer<typeof challanDraftFieldsSchema>;

export const challanDraftSaveSchema = object({
  companyId: id.optional(),
  revision: revision.nullable().optional(),
  fields: challanDraftFieldsSchema,
});
export type ChallanDraftSave = ZodInfer<typeof challanDraftSaveSchema>;

export const challanDraftRecordSchema = challanDraftFieldsSchema.extend({
  companyId: id,
  id,
  revision,
  createdAt: iso.datetime(),
  updatedAt: iso.datetime(),
});
export type ChallanDraftRecord = ZodInfer<typeof challanDraftRecordSchema>;

/** Normal challan fields for converting a stored draft through normal validation. */
export function draftToChallanFields(draft: ChallanDraftRecord): ChallanFields {
  const challanType = draft.challanType === "custom" ? "custom" : "delivery";
  return {
    companyId: draft.companyId,
    challanType,
    seriesCode: draft.seriesCode || CHALLAN_SERIES[challanType],
    customHeading: draft.customHeading,
    date: draft.date,
    partyId: draft.partyId ?? "",
    partyName: draft.partyName,
    deliveryLocationId: draft.deliveryLocationId,
    deliveryLocationLabel: draft.deliveryLocationLabel,
    tareItems: draft.tareItems,
    remarks: draft.remarks,
    rows: draft.rows.map((row) => ({
      key: row.key,
      boxNo: row.boxNo,
      lotNo: row.lotNo,
      denier: row.denier,
      colorId: row.colorId,
      colorLabel: row.colorLabel,
      bags: row.bags,
      cones: row.cones,
      grossKg: row.grossKg,
      baseTareKg: row.baseTareKg,
      lessKg: row.lessKg,
      orderId: row.orderId ?? null,
      orderLineId: row.orderLineId ?? null,
      lotId: row.lotId ?? null,
      lotKey: row.lotKey ?? null,
    })),
  };
}

/** Job Work fields for converting a stored draft through normal validation. */
export function draftToJobWorkFields(draft: ChallanDraftRecord): JobWorkFields {
  return {
    companyId: draft.companyId,
    date: draft.date,
    jobWorkerId: draft.jobWorkerId ?? "",
    jobWorkerName: draft.jobWorkerName,
    deliveryLocationId: draft.deliveryLocationId,
    deliveryLocationLabel: draft.deliveryLocationLabel,
    remarks: draft.remarks,
    makeChallan: draft.makeChallan,
    lots: draft.lots,
  };
}
