/**
 * Zod-free shapes for the Match & Analysis screen: quantities only, no money
 * or rates. The server fills the rows for the chosen tab and leaves the other
 * row lists empty.
 */

import {
  WORK_ROLE_PERMISSION_CATALOG,
  type WorkPermission,
} from "./work-role-core";

/**
 * Any business work permission opens Match & Analysis, matching the sidebar,
 * workspace search and the server route. One list keeps all three in step.
 */
export const ANALYSIS_ALLOWED_PERMISSIONS = WORK_ROLE_PERMISSION_CATALOG;

/** Whether a person who answers `canWorkFn` for a permission may read it. */
export function hasAnalysisAccess(
  canWorkFn: (permission: WorkPermission) => boolean,
): boolean {
  return ANALYSIS_ALLOWED_PERMISSIONS.some((permission) =>
    canWorkFn(permission),
  );
}

export const ANALYSIS_TABS = [
  "job_worker",
  "order_flow",
  "packing_godown",
] as const;
export type AnalysisTab = (typeof ANALYSIS_TABS)[number];

export type AnalysisCriteria = {
  company: string;
  tab?: AnalysisTab;
  q?: string;
  first?: string;
  last?: string;
  jobWorker?: string;
};

/** Sent versus received for one worker, lot, denier and shade. */
export type JobWorkerBalanceRow = {
  jobWorkerId: string;
  jobWorkerName: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  sentCones: number;
  receivedCones: number;
  pendingCones: number;
  sentKg: number;
  receivedKg: number;
  pendingKg: number;
  daysPending: number;
  lossGainKg: number;
  lossGainPercent: number;
  rejectKg: number;
  rejectCones: number;
};

/** Ordered to sent, received, packed, dispatched, with the pending balance. */
export type OrderFlowRow = {
  orderId: string;
  orderNumber: number;
  date: string;
  partyName: string;
  status: string;
  orderedKg: number;
  orderedCones: number;
  sentKg: number;
  sentCones: number;
  receivedKg: number;
  receivedCones: number;
  packedKg: number;
  packedCones: number;
  dispatchedKg: number;
  dispatchedCones: number;
  pendingKg: number;
  pendingCones: number;
};

/** Received versus final packed versus sales challan dispatched, per stock group. */
export type PackingGodownRow = {
  key: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  receivedKg: number;
  packedKg: number;
  dispatchedKg: number;
  readyBoxes: number;
  readyKg: number;
};

export const ANALYSIS_ALERT_KINDS = [
  "pending_job_work",
  "overdue_job_work",
  "unmatched_receive",
  "unmatched_packing",
  "unmatched_challan",
  "reject",
] as const;
export type AnalysisAlertKind = (typeof ANALYSIS_ALERT_KINDS)[number];

/** One unmatched or outstanding item the match view calls out. */
export type AnalysisAlertRow = {
  kind: AnalysisAlertKind;
  refId: string;
  refNo: string;
  message: string;
  netKg: number;
};

export type AnalysisTotals = {
  sentKg: number;
  receivedKg: number;
  pendingKg: number;
  packedKg: number;
  dispatchedKg: number;
};

export type AnalysisResponse = {
  tab: AnalysisTab;
  jobWorkerRows: JobWorkerBalanceRow[];
  orderFlowRows: OrderFlowRow[];
  packingRows: PackingGodownRow[];
  alerts: AnalysisAlertRow[];
  totals: AnalysisTotals;
};
