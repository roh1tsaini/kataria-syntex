import { tareItemFormulaKg, type TareAppliesTo } from "./master-normalize";
import type { PackingFields, TareItemSnapshot } from "./packing-challan";
import { formatKgInput, parseKg, roundKg } from "./weight";

export {
  formatTareAppliesTo,
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
  type TareAppliesTo,
} from "./master-normalize";
export { formatKgInput, parseKg, roundKg };
/** Alias for roundKg. */
export const roundKg3 = roundKg;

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

export type TareRowInput = {
  sourceBatchId?: string | null;
  cones: string | number;
  grossKg: string;
  baseTareKg?: string;
  lessKg: string | null;
};

export type TareBreakdownItem = {
  id: string;
  label: string;
  weightKg: number;
  appliesTo: TareAppliesTo;
  totalKg: number;
};

export type TareBreakdown = {
  mode: "packed" | "direct" | "formula" | "zero";
  cones: number;
  items: TareBreakdownItem[];
  baseTareKg: number;
  formulaLessKg: number;
  lessKg: number;
  netKg: number;
};

export type ChallanTareBreakdown = TareBreakdown;

function parseCones(value: string | number): number {
  const cones = typeof value === "number" ? value : Number(value);
  return Number.isFinite(cones) && cones > 0 ? cones : 0;
}

/**
 * One tare calculation for packing boxes, challan rows and receive rows.
 * A packed row (non-empty sourceBatchId) keeps its locked saved lessKg and
 * ignores tareItems and baseTareKg. A direct override (non-null lessKg) uses
 * the typed lessKg but still computes the formula so edit mode can offer
 * "Use formula". Otherwise the header tareItems and the row baseTareKg make
 * the tare. Per-row items count once even with blank or zero cones.
 */
export function tareBreakdown(
  row: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
): TareBreakdown {
  const grossKg = parseKg(row.grossKg);
  const cones = parseCones(row.cones);
  const packed =
    typeof row.sourceBatchId === "string" && row.sourceBatchId.length > 0;
  if (packed) {
    const lessKg = parseKg(row.lessKg);
    return {
      mode: "packed",
      cones,
      items: [],
      baseTareKg: 0,
      formulaLessKg: 0,
      lessKg,
      netKg: roundKg(grossKg - lessKg),
    };
  }
  const items: TareBreakdownItem[] = tareItems.map((item) => ({
    id: item.id,
    label: item.label,
    weightKg: item.weightKg,
    appliesTo: item.appliesTo,
    totalKg: tareItemFormulaKg(item, cones),
  }));
  const baseTareKg = roundKg(parseKg(row.baseTareKg));
  const formulaLessKg = roundKg(
    items.reduce((sum, item) => sum + item.totalKg, 0) + baseTareKg,
  );
  if (row.lessKg !== null) {
    const lessKg = parseKg(row.lessKg);
    return {
      mode: "direct",
      cones,
      items,
      baseTareKg,
      formulaLessKg,
      lessKg,
      netKg: roundKg(grossKg - lessKg),
    };
  }
  const lessKg = formulaLessKg;
  return {
    mode: formulaLessKg > 0 ? "formula" : "zero",
    cones,
    items,
    baseTareKg,
    formulaLessKg,
    lessKg,
    netKg: roundKg(grossKg - lessKg),
  };
}

export function packingBoxTareBreakdown(
  box: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
): TareBreakdown {
  return tareBreakdown(box, tareItems);
}

export function packingBoxWeights(
  box: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
) {
  const breakdown = tareBreakdown(box, tareItems);
  return {
    grossKg: parseKg(box.grossKg),
    lessKg: breakdown.lessKg,
    cones: breakdown.cones,
    netKg: breakdown.netKg,
  };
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
  tareItems: readonly TareItemSnapshot[] = [],
): PackingTotals {
  let totalBoxes = 0;
  let totalCones = 0;
  let totalGrossKg = 0;
  let totalLessKg = 0;
  let totalNetKg = 0;
  let rejectBoxes = 0;
  let rejectNetKg = 0;
  for (const box of boxes) {
    const weights = packingBoxWeights(box, tareItems);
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
    totalGrossKg: roundKg(totalGrossKg),
    totalLessKg: roundKg(totalLessKg),
    totalNetKg: roundKg(totalNetKg),
    rejectBoxes,
    rejectNetKg: roundKg(rejectNetKg),
  };
}

export function challanTareBreakdown(
  row: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
): ChallanTareBreakdown {
  return tareBreakdown(row, tareItems);
}

export function challanRowWeights(
  row: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
) {
  const grossKg = parseKg(row.grossKg);
  const { lessKg, netKg } = challanTareBreakdown(row, tareItems);
  return { grossKg, lessKg, netKg };
}

/** Simple gross, direct less and net weights for a Job Work Send row. */
export function directRowWeights(
  grossKg: string | number | null | undefined,
  lessKg: string | number | null | undefined,
) {
  const gross = parseKg(
    typeof grossKg === "number" ? String(grossKg) : grossKg,
  );
  const less = parseKg(typeof lessKg === "number" ? String(lessKg) : lessKg);
  return { grossKg: gross, lessKg: less, netKg: roundKg(gross - less) };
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
