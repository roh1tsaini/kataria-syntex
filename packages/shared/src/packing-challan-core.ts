import { tareLessGrams } from "./master-normalize";
import type {
  ChallanFields,
  PackingFields,
  TareItemSnapshot,
} from "./packing-challan";

export const CHALLAN_SERIES = {
  delivery: "DC1",
  custom: "CH1",
} as const;
export type ChallanType = keyof typeof CHALLAN_SERIES;

/**
 * Series owned by the Job Work screen, never by a sales challan. The send
 * series keeps the internal kind `job_work_send` and prints as Job Work
 * Challan.
 */
export const JOB_WORK_SERIES = { send: "JW1", receive: "JWR" } as const;
export const JOB_WORK_SERIES_LABELS: Record<
  keyof typeof JOB_WORK_SERIES,
  string
> = {
  send: "Job Work Challan",
  receive: "Job Work Receive",
};

export const CHALLAN_SERIES_LABELS: Record<ChallanType, string> = {
  delivery: "Delivery challan",
  custom: "Custom challan",
};

export const MAX_SERIES_PREFIX_LENGTH = 24;
export const MAX_SERIES_SUFFIX_LENGTH = 24;
/**
 * Longest formatted operation number a record schema accepts: 24-character
 * prefix, one separator, a 16-digit safe-integer sequence, and a 24-character
 * suffix. The stored server sequence fits in fewer digits, leaving headroom.
 */
export const MAX_OPERATION_NUMBER_LENGTH = 80;

/**
 * Formats an automatic operation number: the optional prefix, the plain
 * running number, then the optional trimmed suffix. A blank prefix prints the
 * bare number (`1`, `1/26`). A prefix without a trailing separator gets the
 * existing hyphen, so `DC1`, `1`, `""` and `DC1-`, `1`, `""` both print
 * `DC1-1`; a prefix ending in `-` or `/` appends the number directly
 * (`KS/1`), and suffix text prints directly after the number (`DC1-1A`,
 * `DC1-1/26`).
 */
export function formatOperationNumber(
  prefix: string,
  sequence: number,
  suffix = "",
): string {
  const head = prefix.trim();
  const separator = head && !/[-/]$/.test(head) ? "-" : "";
  return `${head}${separator}${sequence}${suffix.trim()}`;
}

export type ChallanSeriesSetting = {
  series: string;
  challanType: ChallanType | null;
  label: string;
  /** Per-series print terms; blank omits the terms block. */
  terms: string;
  /**
   * Printed before the running number; null defaults to the series code and
   * blank prints plain numbers.
   */
  prefix: string | null;
  /** Printed after the running number; blank adds nothing. */
  suffix: string;
  /** True for a user-created series code, false for a built-in one. */
  isCustom: boolean;
  resetOnFinancialYear: boolean;
  financialYear: string;
  nextNumber: string;
};

export type PackingSortKey = "date" | "lotNo" | "netKg";
export type ChallanSortKey = "date" | "challanNo" | "partyName" | "netKg";
export const JOB_WORK_SEND_SORT_KEYS = [
  "date",
  "sendNo",
  "jobWorkerName",
  "netKg",
] as const;
export type JobWorkSendSortKey = (typeof JOB_WORK_SEND_SORT_KEYS)[number];
export const JOB_WORK_RECEIVE_SORT_KEYS = [
  "date",
  "receiveNo",
  "jobWorkerName",
  "netKg",
] as const;
export type JobWorkReceiveSortKey = (typeof JOB_WORK_RECEIVE_SORT_KEYS)[number];
export const JOB_WORK_PENDING_STATUSES = [
  "open",
  "partial",
  "completed",
] as const;
export type JobWorkPendingStatus = (typeof JOB_WORK_PENDING_STATUSES)[number];

export type OperationCursor = {
  scope: string;
  id: string;
  date: string;
  value?: string | number | null;
};

export type PackingSummary = {
  total: number;
  count: number;
  totalBoxes: number;
  rejectBoxes: number;
  rejectNetKg?: number;
  totalNetKg: number;
};

export type ChallanSummary = {
  total: number;
  count: number;
  totalRows: number;
  totalNetKg: number;
};

export type JobWorkSendSummary = {
  total: number;
  count: number;
  totalRows: number;
  totalNetKg: number;
  pendingKg: number;
};

export type JobWorkReceiveSummary = {
  total: number;
  count: number;
  totalRows: number;
  totalNetKg: number;
  totalGoodKg: number;
  totalRejectKg: number;
};

/** The register summary each operation kind returns with its page. */
export type OperationSummary = {
  packing: PackingSummary;
  challan: ChallanSummary;
  job_work_send: JobWorkSendSummary;
  job_work_receive: JobWorkReceiveSummary;
};

export type PackingRegisterCriteria = {
  company: string;
  q?: string;
  first?: string;
  last?: string;
  rejectOnly?: boolean;
  sort: PackingSortKey;
  direction: "asc" | "desc";
};

export type ChallanRegisterCriteria = {
  company: string;
  q?: string;
  first?: string;
  last?: string;
  challanType?: ChallanType;
  sort: ChallanSortKey;
  direction: "asc" | "desc";
};

export type JobWorkSendRegisterCriteria = {
  company: string;
  q?: string;
  first?: string;
  last?: string;
  jobWorker?: string;
  pendingOnly?: boolean;
  sort: JobWorkSendSortKey;
  direction: "asc" | "desc";
};

export type JobWorkReceiveRegisterCriteria = {
  company: string;
  q?: string;
  first?: string;
  last?: string;
  jobWorker?: string;
  sort: JobWorkReceiveSortKey;
  direction: "asc" | "desc";
};

export function roundKg3(value: number) {
  return Math.round(value * 1000) / 1000 + 0;
}

export function packingBoxWeights(
  box: PackingFields["boxes"][number],
  tubeGrams: number,
  boxGrams: number,
) {
  const factor = box.unit === "g" ? 1000 : 1;
  const grossKg = roundKg3(Number(box.gross) / factor);
  const cones = Number(box.cones);
  const lessKg = roundKg3(
    box.manualLess
      ? Number(box.less) / factor
      : tareLessGrams(cones, tubeGrams, boxGrams) / 1000,
  );
  return { grossKg, lessKg, cones, netKg: roundKg3(grossKg - lessKg) };
}

export type PackingTotals = {
  totalBoxes: number;
  totalCones: number;
  totalGrossKg: number;
  totalLessKg: number;
  totalNetKg: number;
  rejectBoxes: number;
  rejectNetKg: number;
};

/**
 * Packing totals for the boxes that count as packed stock. Reject boxes stay
 * in-app information only: their count and net weight are reported
 * separately, never added to the packed totals.
 */
export function packingTotals(
  boxes: readonly PackingFields["boxes"][number][],
  tubeGrams: number,
  boxGrams: number,
): PackingTotals {
  let totalBoxes = 0;
  let totalCones = 0;
  let totalGrossKg = 0;
  let totalLessKg = 0;
  let totalNetKg = 0;
  let rejectBoxes = 0;
  let rejectNetKg = 0;
  for (const box of boxes) {
    const weights = packingBoxWeights(box, tubeGrams, boxGrams);
    if (box.isReject) {
      rejectBoxes += 1;
      rejectNetKg += weights.netKg;
      continue;
    }
    totalBoxes += 1;
    totalCones += weights.cones;
    totalGrossKg += weights.grossKg;
    totalLessKg += weights.lessKg;
    totalNetKg += weights.netKg;
  }
  return {
    totalBoxes,
    totalCones,
    totalGrossKg: roundKg3(totalGrossKg),
    totalLessKg: roundKg3(totalLessKg),
    totalNetKg: roundKg3(totalNetKg),
    rejectBoxes,
    rejectNetKg: roundKg3(rejectNetKg),
  };
}

export type TareHeader = {
  tareItems?: readonly TareItemSnapshot[];
  baseTareGrams?: number;
};

export type ChallanTareBreakdown = {
  mode: "packed" | "direct" | "formula" | "zero";
  cones: number;
  items: { id: string; label: string; grams: number; totalKg: number }[];
  baseTareKg: number;
  formulaLessKg: number;
  lessKg: number;
  netKg: number;
};

function typedKg(value: string | null): number | null {
  if (value === null) return null;
  const kg = Number(value);
  return Number.isFinite(kg) ? roundKg3(kg) : null;
}

export function challanTareBreakdown(
  row: ChallanFields["rows"][number],
  tare?: TareHeader,
): ChallanTareBreakdown {
  const grossKg = roundKg3(Number(row.grossKg));
  const cones = Number(row.cones) || 0;
  const tareItems = tare?.tareItems ?? [];
  const baseTareGrams = tare?.baseTareGrams ?? 0;
  const sumGrams = tareItems.reduce((sum, item) => sum + item.grams, 0);
  const items = tareItems.map((item) => ({
    id: item.id,
    label: item.label,
    grams: item.grams,
    totalKg: roundKg3((cones * item.grams) / 1000),
  }));
  const baseTareKg = roundKg3(baseTareGrams / 1000);
  const formulaLessKg = roundKg3((cones * sumGrams + baseTareGrams) / 1000);
  let mode: ChallanTareBreakdown["mode"];
  let lessKg: number;
  if (row.sourceBatchId !== null) {
    mode = "packed";
    lessKg = typedKg(row.lessKg) ?? 0;
  } else if (row.lessKg !== null) {
    mode = "direct";
    lessKg = typedKg(row.lessKg) ?? 0;
  } else {
    lessKg = formulaLessKg;
    mode =
      formulaLessKg > 0 || tareItems.length > 0 || baseTareGrams > 0
        ? "formula"
        : "zero";
  }
  return {
    mode,
    cones,
    items,
    baseTareKg,
    formulaLessKg,
    lessKg,
    netKg: roundKg3(grossKg - lessKg),
  };
}

export function challanRowWeights(
  row: ChallanFields["rows"][number],
  tare?: TareHeader,
) {
  const grossKg = roundKg3(Number(row.grossKg));
  const { lessKg, netKg } = challanTareBreakdown(row, tare);
  return { grossKg, lessKg, netKg };
}

export const OPERATION_KINDS = [
  "packing",
  "challan",
  "job_work_send",
  "job_work_receive",
] as const;
export type OperationKind = (typeof OPERATION_KINDS)[number];

/**
 * What a packed box is doing now: free in the pool, out with a job worker, on
 * a sales challan, or a reject. `ref*` names the document holding it.
 */
export type BoxAllocationStatus = {
  status: "available" | "sent_to_jw" | "on_challan" | "reject";
  refId: string | null;
  refNo: string | null;
  refKind: "job_work_send" | "challan" | null;
};

export type StockChoice = {
  id: string;
  lotNo: string | null;
  denier: string | null;
  colorId: string | null;
  availableKg: number;
  box: { boxNo: string; grossKg: number; lessKg: number; cones: number } | null;
  orderId?: string | null;
  orderNo?: string | null;
  customerId?: string | null;
  sourceKind?: "packing" | "job_work_receive";
  sourceRecordId?: string;
};

/** A received job-work lot Packing can pull back in through its Receive link. */
export type ReceiveStockChoice = {
  id: string;
  receiveNo: string;
  date: string;
  jobWorkerId: string;
  jobWorkerName: string;
  orderId: string | null;
  orderNo: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  goodKg: number;
  packedKg: number;
  remainingKg: number;
  cones: number;
};
