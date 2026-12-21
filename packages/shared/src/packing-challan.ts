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
import {
  CHALLAN_SERIES,
  JOB_WORK_PENDING_STATUSES,
  JOB_WORK_RECEIVE_SORT_KEYS,
  JOB_WORK_SEND_SORT_KEYS,
  JOB_WORK_SERIES,
  MAX_OPERATION_NUMBER_LENGTH,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
  challanRowWeights,
  packingBoxWeights,
} from "./packing-challan-core";
import type { ChallanType } from "./packing-challan-core";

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
  grams: zNumber().nonnegative().max(1_000_000),
});
export type TareItemSnapshot = ZodInfer<typeof tareItemSnapshotSchema>;

const box = object({
  key: id,
  boxNo: text(32),
  unit: zEnum(["kg", "g"]),
  gross: weight,
  cones: count.refine((value) => value !== ""),
  manualLess: boolean(),
  less: weight,
  isReject: boolean(),
  rejectNote: text(160),
});

const packing = object({
  companyId: id,
  date: iso.date(),
  lotNo: text(40),
  colorId: id.nullable(),
  colorLabel: text(120),
  denier: text(60),
  customerId: id.nullable().default(null),
  customerName: text(120).default(""),
  orderId: id.nullable().default(null),
  orderNo: text(32).default(""),
  sourceReceiveId: id.nullable().default(null),
  sourceReceiveNo: text(MAX_OPERATION_NUMBER_LENGTH).default(""),
  tubeTareId: id.nullable(),
  tubeTareLabel: text(120),
  tubeGrams: zNumber().nonnegative().max(1_000_000),
  boxTareId: id.nullable(),
  boxTareLabel: text(120),
  boxGrams: zNumber().nonnegative().max(1_000_000),
  remarks: text(1000),
  boxes: array(box).min(1).max(100),
});

export const packingFieldsSchema = packing.refine(
  (value) =>
    new Set(value.boxes.map((row) => row.key)).size === value.boxes.length &&
    value.boxes.every(
      // A hand-entered tare may stay blank: packingBoxWeights reads a blank
      // less as zero, so a box weighed straight to net keeps net = gross.
      // Auto tare is untouched: without manualLess the cones set the tare.
      (row) =>
        packingBoxWeights(row, value.tubeGrams, value.boxGrams).netKg > 0,
    ),
);
export type PackingFields = ZodInfer<typeof packing>;

const item = object({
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

const challanItem = object({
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
  lessKg: weight.nullable().default(null),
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
  orderId: id.nullable().default(null),
  orderNo: text(32).default(""),
  deliveryLocationId: id.nullable(),
  deliveryLocationLabel: text(1000),
  tareItems: array(tareItemSnapshotSchema).max(50).default([]),
  baseTareGrams: zNumber().nonnegative().max(1_000_000).default(0),
  remarks: text(1000),
  rows: array(challanItem).min(1).max(100),
});

export const challanFieldsSchema = challan.refine((value) => {
  if (value.challanType === "custom") {
    if (
      !value.customHeading ||
      value.orderId !== null ||
      value.orderNo !== "" ||
      value.rows.some((row) => row.sourceBatchId !== null) ||
      value.seriesCode === "BOX" ||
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
    (value.seriesCode === "BOX" ||
      Object.values(CHALLAN_SERIES).some((code) => code === value.seriesCode) ||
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
        (row.sourceBatchId !== null ||
          (Boolean(row.lotNo || row.boxNo) && Boolean(row.denier))) &&
        challanRowWeights(row, value).netKg > 0,
    )
  );
});
export type ChallanFields = ZodInfer<typeof challan>;

const revision = zNumber().int().positive().max(2_147_483_647);
const save = {
  revision: revision.nullable(),
  reason: text(1000).default(""),
};
export const packingSaveSchema = object({
  ...save,
  fields: packingFieldsSchema,
});
export const challanSaveSchema = object({
  ...save,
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

export const packingRecordSchema = packing.extend({
  ...record,
  financialYear: text(16).default(""),
  boxes: array(box.extend({ batchId: id })),
  totalBoxes: zNumber(),
  rejectBoxes: zNumber(),
  rejectNetKg: zNumber().optional(),
  availableBoxes: zNumber().optional(),
  availableNetKg: zNumber().optional(),
});

export const challanRecordSchema = challan.extend({
  ...record,
  challanNo: text(MAX_OPERATION_NUMBER_LENGTH).min(1),
  financialYear: text(16).default(""),
  reason: text(1000),
  totalRows: zNumber(),
  totalBags: zNumber(),
});

const jobWorkSend = object({
  companyId: id,
  date: iso.date(),
  dueDate: iso.date().nullable().default(null),
  jobWorkerId: id,
  jobWorkerName: text(120).min(1),
  orderId: id.nullable().default(null),
  orderNo: text(32).default(""),
  remarks: text(1000).default(""),
  closedManually: boolean().default(false),
  rows: array(item).min(1).max(100),
});

export const jobWorkSendFieldsSchema = jobWorkSend.superRefine((value, ctx) => {
  const keys = value.rows.map((row) => row.key);
  if (new Set(keys).size !== keys.length)
    ctx.addIssue({
      code: "custom",
      path: ["rows"],
      message: "Each row reference must be unique.",
    });
  value.rows.forEach((row, index) => {
    if (
      row.sourceBatchId === null &&
      (!(row.lotNo || row.boxNo) || !row.denier)
    )
      ctx.addIssue({
        code: "custom",
        path: ["rows", index],
        message: "A loose row needs a lot or box number and a denier.",
      });
    if (challanRowWeights(row).netKg <= 0)
      ctx.addIssue({
        code: "custom",
        path: ["rows", index, "grossKg"],
        message: "Net weight must be more than zero.",
      });
  });
});

export type JobWorkSendFields = ZodInfer<typeof jobWorkSend>;

export const jobWorkSendSaveSchema = object({
  ...save,
  fields: jobWorkSendFieldsSchema,
});

export const jobWorkSendRecordSchema = jobWorkSend.extend({
  ...record,
  sendNo: text(MAX_OPERATION_NUMBER_LENGTH).min(1),
  financialYear: text(16).default(""),
  reason: text(1000),
  totalRows: zNumber(),
  totalBags: zNumber(),
  totalCones: zNumber(),
  totalGrossKg: zNumber(),
  totalLessKg: zNumber(),
  totalNetKg: zNumber(),
  receivedGoodKg: zNumber().optional(),
  receivedRejectKg: zNumber().optional(),
  receivedCones: zNumber().optional(),
  pendingStatus: zEnum(JOB_WORK_PENDING_STATUSES).optional(),
});

export const jobWorkSendCloseSchema = object({
  revision,
  closed: boolean(),
});

export const sendLinkSchema = object({
  sendId: id,
  sendNo: text(MAX_OPERATION_NUMBER_LENGTH).default(""),
});

const jobWorkReceiveRow = object({
  key: id,
  unit: zEnum(["kg", "g"]),
  boxNo: text(32),
  lotNo: text(60),
  denier: text(60),
  colorId: id.nullable(),
  colorLabel: text(120),
  bags: count,
  cones: count,
  gross: weight,
  manualLess: boolean(),
  less: weight,
  isReject: boolean(),
  rejectNote: text(160),
});

export const jobWorkReceiveRowSchema = jobWorkReceiveRow.superRefine(
  (row, ctx) => {
    if (!row.denier)
      ctx.addIssue({
        code: "custom",
        path: ["denier"],
        message: "Denier is required.",
      });
    if (row.manualLess && row.less === "")
      ctx.addIssue({
        code: "custom",
        path: ["less"],
        message: "A manual tare needs a weight.",
      });
  },
);

const jobWorkReceive = object({
  companyId: id,
  date: iso.date(),
  jobWorkerId: id,
  jobWorkerName: text(120).min(1),
  workerChallanNo: text(60).default(""),
  orderId: id.nullable().default(null),
  orderNo: text(32).default(""),
  sendLinks: array(sendLinkSchema).max(50).default([]),
  closeLinkedSends: boolean().default(false),
  alreadyPacked: boolean().default(false),
  tubeTareId: id.nullable().default(null),
  tubeTareLabel: text(120).default(""),
  tubeGrams: zNumber().nonnegative().max(1_000_000).default(0),
  boxTareId: id.nullable().default(null),
  boxTareLabel: text(120).default(""),
  boxGrams: zNumber().nonnegative().max(1_000_000).default(0),
  remarks: text(1000).default(""),
  rows: array(jobWorkReceiveRowSchema).min(1).max(100),
});

export const jobWorkReceiveFieldsSchema = jobWorkReceive.superRefine(
  (value, ctx) => {
    const keys = value.rows.map((row) => row.key);
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({
        code: "custom",
        path: ["rows"],
        message: "Each row reference must be unique.",
      });
    const sendIds = value.sendLinks.map((link) => link.sendId);
    if (new Set(sendIds).size !== sendIds.length)
      ctx.addIssue({
        code: "custom",
        path: ["sendLinks"],
        message: "Each send can be linked once.",
      });
    value.rows.forEach((row, index) => {
      if (value.alreadyPacked && row.cones === "")
        ctx.addIssue({
          code: "custom",
          path: ["rows", index, "cones"],
          message: "Packed cartons need a cone count.",
        });
      if (packingBoxWeights(row, value.tubeGrams, value.boxGrams).netKg <= 0)
        ctx.addIssue({
          code: "custom",
          path: ["rows", index, "gross"],
          message: "Net weight must be more than zero.",
        });
    });
  },
);
export type JobWorkReceiveFields = ZodInfer<typeof jobWorkReceive>;

export const jobWorkReceiveSaveSchema = object({
  ...save,
  fields: jobWorkReceiveFieldsSchema,
});

export const jobWorkReceiveRecordRowSchema = jobWorkReceiveRow.extend({
  batchId: id.nullable().default(null),
});

export const jobWorkReceiveRecordSchema = jobWorkReceive.extend({
  ...record,
  receiveNo: text(MAX_OPERATION_NUMBER_LENGTH).min(1),
  financialYear: text(16).default(""),
  reason: text(1000),
  rows: array(jobWorkReceiveRecordRowSchema).min(1).max(100),
  totalRows: zNumber(),
  totalBags: zNumber(),
  totalCones: zNumber(),
  totalGoodKg: zNumber(),
  totalRejectKg: zNumber(),
  totalGrossKg: zNumber(),
  totalLessKg: zNumber(),
  totalNetKg: zNumber(),
  packedKg: zNumber().optional(),
  remainingToPackKg: zNumber().optional(),
});

const optionalText = (max: number) => string().trim().max(max).default("");

const BUILT_IN_SERIES_TYPES: ReadonlyMap<string, ChallanType> = new Map([
  [CHALLAN_SERIES.delivery, "delivery"],
  [CHALLAN_SERIES.custom, "custom"],
  [JOB_WORK_SERIES.send, "custom"],
  [JOB_WORK_SERIES.receive, "custom"],
]);

export const challanSeriesSettingInputSchema = object({
  // JW1 and JWR are job-work series and keep their own settings; BOX is the
  // permanent carton sequence and can never be reconfigured.
  series: challanSeriesSchema.refine((value) => value !== "BOX"),
  resetOnFinancialYear: boolean(),
  label: optionalText(80),
  challanType: zEnum(["delivery", "custom"]).optional(),
  terms: optionalText(4000),
  prefix: string().trim().max(MAX_SERIES_PREFIX_LENGTH).optional(),
  suffix: optionalText(MAX_SERIES_SUFFIX_LENGTH),
}).superRefine((value, ctx) => {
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

export const packingRegisterCriteriaSchema = object({
  company: id,
  q: text(1000).optional(),
  first: iso.date().optional(),
  last: iso.date().optional(),
  rejectOnly: zEnum(["1", "true", "0", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  sort: zEnum(["date", "lotNo", "netKg"]).default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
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

export const jobWorkSendRegisterCriteriaSchema = object({
  company: id,
  q: text(1000).optional(),
  first: iso.date().optional(),
  last: iso.date().optional(),
  jobWorker: id.optional(),
  pendingOnly: zEnum(["1", "true", "0", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  sort: zEnum(JOB_WORK_SEND_SORT_KEYS).default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
});

export const jobWorkReceiveRegisterCriteriaSchema = object({
  company: id,
  q: text(1000).optional(),
  first: iso.date().optional(),
  last: iso.date().optional(),
  jobWorker: id.optional(),
  sort: zEnum(JOB_WORK_RECEIVE_SORT_KEYS).default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
});

export type PackingRecord = ZodInfer<typeof packingRecordSchema>;
export type ChallanRecord = ZodInfer<typeof challanRecordSchema>;
export type JobWorkSendRecord = ZodInfer<typeof jobWorkSendRecordSchema>;
export type JobWorkReceiveRecord = ZodInfer<typeof jobWorkReceiveRecordSchema>;
export type PackingSave = ZodInfer<typeof packingSaveSchema>;
export type ChallanSave = ZodInfer<typeof challanSaveSchema>;
export type JobWorkSendSave = ZodInfer<typeof jobWorkSendSaveSchema>;
export type JobWorkReceiveSave = ZodInfer<typeof jobWorkReceiveSaveSchema>;
export type JobWorkSendClose = ZodInfer<typeof jobWorkSendCloseSchema>;
export type OperationRecords = {
  packing: PackingRecord;
  challan: ChallanRecord;
  job_work_send: JobWorkSendRecord;
  job_work_receive: JobWorkReceiveRecord;
};
