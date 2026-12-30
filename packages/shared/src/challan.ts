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
  CHALLAN_TYPES,
  MAX_CHALLAN_START_NUMBER,
  MAX_CHALLAN_TYPE_NAME_LENGTH,
  MAX_OPERATION_NUMBER_LENGTH,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  challanRowWeights,
} from "./challan-core";
import { jobWorkLotInputSchema, type JobWorkRecord } from "./job-work-flow";
import { hasAtMostThreeDecimals, weightPrecisionError } from "./weight";

export { formatKgInput, tareBreakdown } from "./challan-core";
export {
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

const challan = object({
  companyId: id,
  challanType: zEnum(["delivery", "custom"]),
  typeId: id,
  /** The type's name when the challan was made. The server fills it in. */
  typeName: text(MAX_CHALLAN_TYPE_NAME_LENGTH).default(""),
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
  // Paper alone: a print-only challan never touches an order or a lot.
  if (
    value.challanType === "custom" &&
    value.rows.some(
      (row) =>
        row.orderId !== null || row.orderLineId !== null || row.lotId !== null,
    )
  )
    return false;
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

const storedTareItemSnapshotSchema = tareItemSnapshotSchema.extend({
  appliesTo: zEnum(TARE_APPLIES_TO),
});

const storedChallanItem = challanItem.extend({
  baseTareKg: weight,
  lessKg: weight.nullable(),
  orderId: id.nullable(),
  orderLineId: id.nullable(),
  lotId: id.nullable(),
});

export const challanRecordSchema = challan.extend({
  tareItems: array(storedTareItemSnapshotSchema).max(50),
  rows: array(storedChallanItem).min(1).max(100),
  ...record,
  typeName: text(MAX_CHALLAN_TYPE_NAME_LENGTH).min(1),
  challanNo: text(MAX_OPERATION_NUMBER_LENGTH).min(1),
  financialYear: text(16),
  reason: text(1000),
  finishLineIds: array(id).max(100),
  totalRows: zNumber(),
  totalBags: zNumber(),
});

/** One challan type as its setup form saves it. */
export const challanTypeSaveSchema = object({
  companyId: id,
  name: text(MAX_CHALLAN_TYPE_NAME_LENGTH).min(1),
  challanType: zEnum(CHALLAN_TYPES),
  prefix: text(MAX_SERIES_PREFIX_LENGTH).default(""),
  suffix: text(MAX_SERIES_SUFFIX_LENGTH).default(""),
  terms: text(4000).default(""),
  resetOnFinancialYear: boolean().default(false),
  /** Sent only when someone sets it, so a slow form never turns numbers back. */
  nextNumber: zNumber().int().min(1).max(MAX_CHALLAN_START_NUMBER).optional(),
});
export type ChallanTypeSave = ZodInfer<typeof challanTypeSaveSchema>;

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
  typeId: id.optional(),
  challanType: zEnum(CHALLAN_TYPES).optional(),
  sort: zEnum(["date", "challanNo", "partyName", "netKg"]).default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
});

export type ChallanRecord = ZodInfer<typeof challanRecordSchema>;
export type ChallanSave = ZodInfer<typeof challanSaveSchema>;
export type OperationRecords = {
  challan: ChallanRecord;
  job_work: JobWorkRecord;
};

/** One line of the Challans register: every kind of challan sits in one list. */
export type ChallanRegisterRecord =
  | ({ kind: "challan" } & ChallanRecord)
  | ({ kind: "job_work" } & JobWorkRecord);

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
  challanType: zEnum(CHALLAN_TYPES).default("delivery"),
  typeId: draftNullableId,
  typeName: draftText(MAX_CHALLAN_TYPE_NAME_LENGTH),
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
