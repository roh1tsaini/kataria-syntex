/**
 * Zod schemas and inferred types for the new Job Work flow, Order rows
 * register, and Tracker endpoints.
 */
import {
  array,
  boolean,
  iso,
  number as zNumber,
  object,
  strictObject,
  string,
  union,
  enum as zEnum,
  null as zNull,
} from "zod";
import type { infer as ZodInfer, ZodType } from "zod";
import { tareItemSnapshotSchema } from "./tare-item";
import {
  PACK_TYPES,
  boxNetKg,
  MAX_CHALLAN_TYPE_NAME_LENGTH,
  MAX_OPERATION_NUMBER_LENGTH,
} from "./challan-core";
import {
  JOB_WORK_LOT_STATES,
  ORDER_ROW_NEEDS,
  ORDER_ROW_STAGES,
  RETURN_REST_MODES,
  type OrderRowNeeds,
  type OrderRowProgress,
} from "./flow-core";
import { hasAtMostThreeDecimals, weightPrecisionError } from "./weight";

export * from "./flow-core";

const id = string().trim().min(1).max(36).toLowerCase();
const idsList = string()
  .trim()
  .max(8000)
  .transform((raw) => [
    ...new Set(
      raw
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean),
    ),
  ])
  .refine(
    (list) => list.length <= 200 && list.every((item) => item.length <= 36),
    "Request at most 200 ids.",
  )
  .optional();
const text = (max: number) => string().trim().max(max);
const revision = zNumber().int().positive().max(2_147_483_647);

const optionalQtyText = (max: number, whole = false) =>
  text(24).refine((value) => {
    if (!value) return true;
    const pattern = whole ? /^\d+$/ : /^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/;
    if (!pattern.test(value)) return false;
    const num = Number(value);
    return (
      Number.isFinite(num) &&
      num <= max &&
      (!whole || Number.isSafeInteger(num))
    );
  });

const coneText = optionalQtyText(1_000_000, true);
const kgText = optionalQtyText(100_000_000);

const nonNegativeInt = zNumber().int().nonnegative().max(1_000_000);
const nonNegativeKg = zNumber()
  .finite()
  .nonnegative()
  .max(100_000_000)
  .refine(hasAtMostThreeDecimals, weightPrecisionError());

export const jobWorkAllocationSchema = object({
  orderId: id,
  orderLineId: id,
  orderNo: text(32).default(""),
  partyName: text(120).default(""),
  cones: nonNegativeInt.nullable().default(null),
});
export type JobWorkAllocation = ZodInfer<typeof jobWorkAllocationSchema>;

export const jobWorkRedyeRefSchema = object({
  lotId: id,
  lotNo: text(60).default(""),
  cones: zNumber().int().positive().max(1_000_000),
});
export type JobWorkRedyeRef = ZodInfer<typeof jobWorkRedyeRefSchema>;

export const jobWorkBoxSchema = object({
  key: id,
  boxNo: text(32).default(""),
  cones: coneText.default(""),
  grossKg: kgText.default(""),
  packingTareKg: kgText.default(""),
  /** Tare items of the challan left out of this box. */
  skipTareIds: array(id).max(50).default([]),
  packType: zEnum(PACK_TYPES).default("box"),
});
export type JobWorkBox = ZodInfer<typeof jobWorkBoxSchema>;

export const jobWorkLotInputSchema = object({
  key: id,
  id: id.optional(),
  lotNo: text(60).default(""),
  denier: text(60).min(1),
  colorId: id.nullable().default(null),
  colorLabel: text(120).default(""),
  allocations: array(jobWorkAllocationSchema).max(100).default([]),
  redyeOf: array(jobWorkRedyeRefSchema).max(50).default([]),
  boxes: array(jobWorkBoxSchema).min(1).max(100),
});
export type JobWorkLotInput = ZodInfer<typeof jobWorkLotInputSchema>;

export const jobWorkFieldsSchema = object({
  companyId: id,
  date: iso.date(),
  jobWorkerId: id,
  jobWorkerName: text(120).min(1),
  deliveryLocationId: id.nullable().default(null),
  deliveryLocationLabel: text(1000).default(""),
  remarks: text(1000).default(""),
  makeChallan: boolean().default(true),
  /** The firm's own challan type; needed whenever a challan is made. */
  typeId: id.nullable().default(null),
  tareItems: array(tareItemSnapshotSchema).max(50).default([]),
  lots: array(jobWorkLotInputSchema).min(1).max(50),
}).superRefine((value, ctx) => {
  if (value.makeChallan && !value.typeId) {
    ctx.addIssue({
      code: "custom",
      path: ["typeId"],
      message: "Choose a challan type.",
    });
  }
  const lotKeys = new Set<string>();
  const boxKeys = new Set<string>();
  const typedLotNos = new Set<string>();
  value.lots.forEach((lot, lotIndex) => {
    if (lotKeys.has(lot.key)) {
      ctx.addIssue({
        code: "custom",
        path: ["lots", lotIndex, "key"],
        message: "Each lot key must be unique.",
      });
    }
    lotKeys.add(lot.key);
    const trimmedLotNo = lot.lotNo.trim().toLowerCase();
    if (trimmedLotNo) {
      if (typedLotNos.has(trimmedLotNo)) {
        ctx.addIssue({
          code: "custom",
          path: ["lots", lotIndex, "lotNo"],
          message: "Each lot number must be unique.",
        });
      }
      typedLotNos.add(trimmedLotNo);
    }
    lot.boxes.forEach((box, boxIndex) => {
      if (boxKeys.has(box.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["lots", lotIndex, "boxes", boxIndex, "key"],
          message: "Each box key must be unique.",
        });
      }
      boxKeys.add(box.key);
      const cones = box.cones ? Number(box.cones) : 0;
      const net = boxNetKg(box, value.tareItems);
      if (box.grossKg && net !== null && net < 0) {
        ctx.addIssue({
          code: "custom",
          path: ["lots", lotIndex, "boxes", boxIndex, "packingTareKg"],
          message: "Tare weight cannot exceed gross weight.",
        });
      }
      if (!(cones > 0 || (net !== null && net > 0))) {
        ctx.addIssue({
          code: "custom",
          path: ["lots", lotIndex, "boxes", boxIndex],
          message: "Enter cones above zero or a weight above zero.",
        });
      }
    });
  });
});
export type JobWorkFields = ZodInfer<typeof jobWorkFieldsSchema>;

export const jobWorkSaveSchema = object({
  revision: revision.nullable(),
  reason: text(1000).default(""),
  draftId: id.nullable().optional(),
  fields: jobWorkFieldsSchema,
});
export type JobWorkSave = ZodInfer<typeof jobWorkSaveSchema>;

export const jobWorkLotRecordSchema = jobWorkLotInputSchema.extend({
  id,
  isRedye: boolean().default(false),
  sentCones: nonNegativeInt.nullable(),
  sentKg: nonNegativeKg.nullable(),
});
export type JobWorkLotRecord = ZodInfer<typeof jobWorkLotRecordSchema>;

export const jobWorkRecordSchema = object({
  companyId: id,
  date: iso.date(),
  jobWorkerId: id,
  jobWorkerName: text(120).min(1),
  deliveryLocationId: id.nullable().default(null),
  deliveryLocationLabel: text(1000).default(""),
  remarks: text(1000).default(""),
  makeChallan: boolean().default(true),
  typeId: id.nullable(),
  /** The type's name when the challan was made; blank without a challan. */
  typeName: text(MAX_CHALLAN_TYPE_NAME_LENGTH),
  tareItems: array(tareItemSnapshotSchema).max(50),
  id,
  revision,
  updatedAt: iso.datetime(),
  challanNo: text(MAX_OPERATION_NUMBER_LENGTH).nullable(),
  financialYear: text(16).default(""),
  reason: text(1000).default(""),
  lots: array(jobWorkLotRecordSchema).min(1).max(50),
  totalLots: zNumber().int().nonnegative(),
  totalBoxes: zNumber().int().nonnegative(),
  totalCones: nonNegativeInt.nullable(),
  totalGrossKg: nonNegativeKg.nullable(),
  totalLessKg: nonNegativeKg.nullable(),
  totalNetKg: nonNegativeKg.nullable(),
});
export type JobWorkRecord = ZodInfer<typeof jobWorkRecordSchema>;

export const jobWorkReturnRecordSchema = object({
  id,
  lotId: id,
  date: iso.date(),
  cones: nonNegativeInt.nullable(),
  kg: nonNegativeKg.nullable(),
  rejectedCones: nonNegativeInt,
  rejectedKg: nonNegativeKg,
  note: text(1000),
  createdBy: string().max(36),
  createdAt: string(),
});
export type JobWorkReturnRecord = ZodInfer<typeof jobWorkReturnRecordSchema>;

export const jobWorkLotStateSchema = object({
  id,
  recordId: id,
  challanNo: text(MAX_OPERATION_NUMBER_LENGTH).nullable(),
  makeChallan: boolean(),
  position: zNumber().int().nonnegative(),
  lotNo: text(60),
  denier: text(60),
  colorId: id.nullable(),
  colorLabel: text(120),
  jobWorkerId: id,
  jobWorkerName: text(120),
  date: iso.date(),
  sentCones: nonNegativeInt.nullable(),
  sentKg: nonNegativeKg.nullable(),
  isRedye: boolean(),
  closedAt: string().nullable(),
  lostCones: nonNegativeInt,
  lostKg: nonNegativeKg,
  rejectsRemovedCones: nonNegativeInt,
  state: zEnum(JOB_WORK_LOT_STATES),
  counted: boolean(),
  hasReturn: boolean(),
  returnedCones: nonNegativeInt.nullable(),
  returnedKg: nonNegativeKg.nullable(),
  goodCones: nonNegativeInt.nullable(),
  goodKg: nonNegativeKg.nullable(),
  rejectedCones: nonNegativeInt,
  rejectedKg: nonNegativeKg,
  pendingCones: nonNegativeInt.nullable(),
  pendingKg: nonNegativeKg.nullable(),
  availableRejectsCones: nonNegativeInt,
  weightDiffKg: zNumber().finite().nullable(),
  redyedFromCones: nonNegativeInt,
  allocations: array(jobWorkAllocationSchema),
  redyeOf: array(jobWorkRedyeRefSchema),
  returns: array(jobWorkReturnRecordSchema).optional(),
});
export type JobWorkLotStateRecord = ZodInfer<typeof jobWorkLotStateSchema>;

export const jobWorkRecordDetailSchema = object({
  record: jobWorkRecordSchema,
  lotStates: array(jobWorkLotStateSchema),
});
export type JobWorkRecordDetail = ZodInfer<typeof jobWorkRecordDetailSchema>;

export const jobWorkReturnCreateSchema = object({
  company: id.optional(),
  date: iso.date(),
  cones: nonNegativeInt.nullable().optional(),
  kg: nonNegativeKg.nullable().optional(),
  rejectedCones: nonNegativeInt.optional().default(0),
  rejectedKg: nonNegativeKg.optional().default(0),
  note: text(1000).optional().default(""),
  rest: zEnum(RETURN_REST_MODES).optional().default("pending"),
});
export type JobWorkReturnCreate = ZodInfer<typeof jobWorkReturnCreateSchema>;

export const jobWorkBulkReturnSchema = object({
  company: id.optional(),
  lotIds: array(id).min(1).max(100),
  date: iso.date(),
});
export type JobWorkBulkReturn = ZodInfer<typeof jobWorkBulkReturnSchema>;

export const jobWorkReturnUpdateSchema = object({
  company: id.optional(),
  date: iso.date(),
  cones: nonNegativeInt.nullable().optional(),
  kg: nonNegativeKg.nullable().optional(),
  rejectedCones: nonNegativeInt.optional().default(0),
  rejectedKg: nonNegativeKg.optional().default(0),
  note: text(1000).optional().default(""),
  rest: zEnum(RETURN_REST_MODES).optional(),
});
export type JobWorkReturnUpdate = ZodInfer<typeof jobWorkReturnUpdateSchema>;

export const jobWorkLotAssignSchema = object({
  company: id.optional(),
  colorId: id.nullable().optional(),
  allocations: array(
    object({
      orderId: id,
      orderLineId: id,
      cones: nonNegativeInt.nullable().default(null),
    }),
  )
    .max(100)
    .optional(),
});
export type JobWorkLotAssign = ZodInfer<typeof jobWorkLotAssignSchema>;

export const jobWorkRejectRemoveSchema = object({
  company: id.optional(),
  cones: zNumber()
    .int()
    .safe()
    .refine((v) => v !== 0, "Enter a non-zero count."),
});
export type JobWorkRejectRemove = ZodInfer<typeof jobWorkRejectRemoveSchema>;

export const nextNumbersSchema = object({
  lot: zNumber().int().positive(),
  jobBox: zNumber().int().positive(),
  deliveryBox: zNumber().int().positive(),
});
export type NextNumbersPreview = ZodInfer<typeof nextNumbersSchema>;

export const jobWorkRejectItemSchema = object({
  lotId: id,
  recordId: id,
  lotNo: text(60),
  date: iso.date(),
  jobWorkerId: id,
  jobWorkerName: text(120),
  denier: text(60),
  colorId: id.nullable(),
  colorLabel: text(120),
  rejectedCones: nonNegativeInt,
  rejectedKg: nonNegativeKg,
  redyedCones: nonNegativeInt,
  removedCones: nonNegativeInt,
  availableCones: nonNegativeInt,
  allocations: array(jobWorkAllocationSchema),
});
export type JobWorkRejectItem = ZodInfer<typeof jobWorkRejectItemSchema>;

export const jobWorkWorkerSummarySchema = object({
  jobWorkerId: id,
  jobWorkerName: text(120),
  sentCones: nonNegativeInt,
  sentKg: nonNegativeKg,
  goodCones: nonNegativeInt,
  goodKg: nonNegativeKg,
  rejectedCones: nonNegativeInt,
  rejectedKg: nonNegativeKg,
  lostCones: nonNegativeInt,
  lostKg: nonNegativeKg,
  pendingCones: nonNegativeInt,
  pendingKg: nonNegativeKg,
  lotsOut: nonNegativeInt,
  conesOutNoOrder: nonNegativeInt,
  uncountedLots: nonNegativeInt,
  oldestOpenDate: iso.date().nullable(),
});
export type JobWorkWorkerSummary = ZodInfer<typeof jobWorkWorkerSummarySchema>;

export const pastConesQuerySchema = object({
  company: id,
  denier: text(60).optional(),
  worker: id.optional(),
});
export const pastConesResponseSchema = object({
  cones: array(zNumber().int().positive()).max(8),
});
export type PastConesResponse = ZodInfer<typeof pastConesResponseSchema>;

export const jobWorkLotsQuerySchema = object({
  company: id,
  ids: idsList,
  worker: id.optional(),
  state: zEnum(["out", "returned", "all"]).default("all"),
  orderLine: id.optional(),
  /** Lots re-dyed from any of these lots. */
  redyeOf: idsList,
  unassigned: zEnum(["1", "true", "0", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
  q: text(1000).optional(),
  cursor: string().max(1000).optional(),
});
export type JobWorkLotsQuery = ZodInfer<typeof jobWorkLotsQuerySchema>;

export const jobWorkLotCursorSchema = strictObject({
  scope: string().min(1).max(128),
  date: iso.date(),
  id,
});
export type JobWorkLotCursor = ZodInfer<typeof jobWorkLotCursorSchema>;

export const jobWorkLotsPageSchema = object({
  lots: array(jobWorkLotStateSchema),
  next: jobWorkLotCursorSchema.nullable(),
  summary: object({
    total: nonNegativeInt,
    count: nonNegativeInt,
    /** Lots still with job workers across the company, before any filter. */
    openTotal: nonNegativeInt,
    outCount: nonNegativeInt,
    partialCount: nonNegativeInt,
    returnedCount: nonNegativeInt,
  }),
});
export type JobWorkLotsPage = ZodInfer<typeof jobWorkLotsPageSchema>;

export const orderRowProgressSchema = strictObject({
  orderedCones: nonNegativeInt.nullable(),
  orderedKg: nonNegativeKg.nullable(),
  sentCones: nonNegativeInt,
  sentKg: nonNegativeKg,
  toSendCones: nonNegativeInt.nullable(),
  toSendKg: nonNegativeKg.nullable(),
  pendingCones: nonNegativeInt,
  pendingKg: nonNegativeKg,
  goodCones: nonNegativeInt,
  goodKg: nonNegativeKg,
  readyCones: nonNegativeInt.nullable(),
  readyKg: nonNegativeKg.nullable(),
  rejectedCones: nonNegativeInt,
  rejectedOpenCones: nonNegativeInt,
  lostCones: nonNegativeInt,
  lostKg: nonNegativeKg,
  deliveredCones: nonNegativeInt,
  deliveredKg: nonNegativeKg,
  counted: boolean(),
  hasReturn: boolean(),
  hasOpenLot: boolean(),
}) satisfies ZodType<OrderRowProgress>;

export const orderRowNeedsSchema = strictObject({
  toSend: boolean(),
  atWorker: boolean(),
  ready: boolean(),
}) satisfies ZodType<OrderRowNeeds>;

export const orderRowNeedSchema = zEnum(ORDER_ROW_NEEDS);
export const orderRowStageSchema = zEnum(ORDER_ROW_STAGES);

export const orderRowSortKeySchema = zEnum(["date", "due", "party"]);
export type OrderRowSortKey = ZodInfer<typeof orderRowSortKeySchema>;

export const orderRowCursorSchema = strictObject({
  scope: string().min(1).max(128),
  date: iso.date(),
  id,
  orderId: id,
  position: zNumber().int().nonnegative(),
  value: union([string().max(250), zNull()]).optional(),
});
export type OrderRowCursor = ZodInfer<typeof orderRowCursorSchema>;

export const orderRowRegisterQuerySchema = object({
  company: id,
  ids: idsList,
  needs: orderRowNeedSchema.optional(),
  party: id.optional(),
  worker: id.optional(),
  denier: text(60).optional(),
  color: id.optional(),
  q: text(1000).optional(),
  sort: orderRowSortKeySchema.default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
  cursor: string().max(1000).optional(),
});
export type OrderRowRegisterQuery = ZodInfer<
  typeof orderRowRegisterQuerySchema
>;

export const orderRowItemSchema = object({
  id,
  orderId: id,
  orderNumber: zNumber().int().positive(),
  orderNo: text(32),
  date: iso.date(),
  dueDate: iso.date().nullable(),
  partyId: id,
  partyName: text(120),
  deliveryLocationId: id.nullable(),
  deliveryLocationAddress: text(1000).nullable(),
  position: zNumber().int().nonnegative(),
  denier: text(60),
  colorId: id.nullable(),
  colorName: text(120).nullable(),
  jobWorkerId: id.nullable(),
  jobWorkerName: text(120).nullable(),
  status: string(),
  stage: orderRowStageSchema,
  needs: orderRowNeedsSchema,
  progress: orderRowProgressSchema,
});
export type OrderRowItem = ZodInfer<typeof orderRowItemSchema>;

export const orderRowPageSchema = object({
  rows: array(orderRowItemSchema),
  next: orderRowCursorSchema.nullable(),
  summary: object({
    total: nonNegativeInt,
    count: nonNegativeInt,
    /** Open rows that match the filters. */
    activeCount: nonNegativeInt,
    /** Open rows across the company, before any filter. */
    openTotal: nonNegativeInt,
    toSendCount: nonNegativeInt,
    atWorkerCount: nonNegativeInt,
    readyCount: nonNegativeInt,
    finishedCount: nonNegativeInt,
    cancelledCount: nonNegativeInt,
  }),
});
export type OrderRowPage = ZodInfer<typeof orderRowPageSchema>;

export const trackerQuerySchema = object({
  company: id,
  tab: zEnum(["orders", "noOrder"]).default("orders"),
  party: id.optional(),
  worker: id.optional(),
  denier: text(60).optional(),
  color: id.optional(),
  first: iso.date().optional(),
  last: iso.date().optional(),
  q: text(1000).optional(),
  direction: zEnum(["asc", "desc"]).default("desc"),
  cursor: string().max(1000).optional(),
});
export type TrackerQuery = ZodInfer<typeof trackerQuerySchema>;

export const trackerCursorSchema = strictObject({
  scope: string().min(1).max(128),
  date: iso.date(),
  id,
});
export type TrackerCursor = ZodInfer<typeof trackerCursorSchema>;

export const trackerEntrySchema = object({
  id,
  kind: zEnum(["order_row", "no_order_lot"]),
  date: iso.date(),
  refNo: text(60),
  partyId: id.nullable(),
  partyName: text(120).nullable(),
  jobWorkerId: id.nullable(),
  jobWorkerName: text(120).nullable(),
  denier: text(60),
  colorId: id.nullable(),
  colorName: text(120).nullable(),
  orderId: id.nullable(),
  lotNo: text(60).nullable(),
  orderedCones: nonNegativeInt.nullable(),
  orderedKg: nonNegativeKg.nullable(),
  sentCones: nonNegativeInt.nullable(),
  sentKg: nonNegativeKg.nullable(),
  goodCones: nonNegativeInt.nullable(),
  goodKg: nonNegativeKg.nullable(),
  rejectedCones: nonNegativeInt,
  rejectedOpenCones: nonNegativeInt,
  lostCones: nonNegativeInt,
  lostKg: nonNegativeKg,
  deliveredCones: nonNegativeInt,
  deliveredKg: nonNegativeKg,
  leftCones: zNumber().int().nullable(),
  leftKg: zNumber().finite().nullable(),
  weightDiffKg: zNumber().finite().nullable(),
  counted: boolean(),
  stage: orderRowStageSchema.nullable(),
  needs: orderRowNeedsSchema.nullable(),
});
export type TrackerEntry = ZodInfer<typeof trackerEntrySchema>;

export const trackerTotalsSchema = object({
  orderedCones: nonNegativeInt,
  orderedKg: nonNegativeKg,
  sentCones: nonNegativeInt,
  sentKg: nonNegativeKg,
  goodCones: nonNegativeInt,
  goodKg: nonNegativeKg,
  rejectedCones: nonNegativeInt,
  rejectedOpenCones: nonNegativeInt,
  lostCones: nonNegativeInt,
  lostKg: nonNegativeKg,
  deliveredCones: nonNegativeInt,
  deliveredKg: nonNegativeKg,
  leftCones: zNumber().int().nullable(),
  leftKg: zNumber().finite().nullable(),
  weightDiffKg: zNumber().finite().nullable(),
});
export type TrackerTotals = ZodInfer<typeof trackerTotalsSchema>;

export const trackerResponseSchema = object({
  tab: zEnum(["orders", "noOrder"]),
  entries: array(trackerEntrySchema),
  next: trackerCursorSchema.nullable(),
  totals: trackerTotalsSchema,
  count: nonNegativeInt,
});
export type TrackerResponse = ZodInfer<typeof trackerResponseSchema>;
