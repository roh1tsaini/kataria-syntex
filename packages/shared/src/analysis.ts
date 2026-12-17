import {
  array,
  enum as zEnum,
  iso,
  number,
  object,
  strictObject,
  string,
} from "zod";
import type { ZodType } from "zod";
import {
  ANALYSIS_ALERT_KINDS,
  ANALYSIS_TABS,
  type AnalysisResponse,
} from "./analysis-core";
export * from "./analysis-core";

const id = string().trim().min(1).max(36);
const kg = number().nonnegative();
const cones = number().int().nonnegative();

export const analysisTabSchema = zEnum(ANALYSIS_TABS);
export const analysisAlertKindSchema = zEnum(ANALYSIS_ALERT_KINDS);

export const analysisQuerySchema = object({
  company: id,
  tab: analysisTabSchema.optional(),
  q: string().trim().max(1000).optional(),
  first: iso.date().optional(),
  last: iso.date().optional(),
  jobWorker: id.optional(),
});

export const jobWorkerBalanceRowSchema = strictObject({
  jobWorkerId: id,
  jobWorkerName: string(),
  lotNo: string(),
  denier: string(),
  colorId: string().nullable(),
  colorLabel: string(),
  sentCones: cones,
  receivedCones: cones,
  pendingCones: number().int(),
  sentKg: kg,
  receivedKg: kg,
  pendingKg: number(),
  daysPending: number().int().nonnegative(),
  lossGainKg: number(),
  lossGainPercent: number(),
  rejectKg: kg,
  rejectCones: cones,
});

export const orderFlowRowSchema = strictObject({
  orderId: id,
  orderNumber: number().int().positive(),
  date: iso.date(),
  partyName: string(),
  status: string(),
  orderedKg: kg,
  orderedCones: cones,
  sentKg: kg,
  sentCones: cones,
  receivedKg: kg,
  receivedCones: cones,
  packedKg: kg,
  packedCones: cones,
  dispatchedKg: kg,
  dispatchedCones: cones,
  pendingKg: number(),
  pendingCones: number().int(),
});

export const packingGodownRowSchema = strictObject({
  key: string().min(1),
  lotNo: string(),
  denier: string(),
  colorId: string().nullable(),
  colorLabel: string(),
  receivedKg: kg,
  packedKg: kg,
  dispatchedKg: kg,
  readyBoxes: cones,
  readyKg: kg,
});

export const analysisAlertRowSchema = strictObject({
  kind: analysisAlertKindSchema,
  refId: id,
  refNo: string(),
  message: string(),
  netKg: kg,
});

export const analysisTotalsSchema = strictObject({
  sentKg: kg,
  receivedKg: kg,
  pendingKg: number(),
  packedKg: kg,
  dispatchedKg: kg,
});

export const analysisResponseSchema = strictObject({
  tab: analysisTabSchema,
  jobWorkerRows: array(jobWorkerBalanceRowSchema),
  orderFlowRows: array(orderFlowRowSchema),
  packingRows: array(packingGodownRowSchema),
  alerts: array(analysisAlertRowSchema),
  totals: analysisTotalsSchema,
}) satisfies ZodType<AnalysisResponse>;
