import { tareItemFormulaKg, type TareAppliesTo } from "./master-normalize";
import type { TareItemSnapshot } from "./challan";
import { formatKgInput, parseKg, roundKg } from "./weight";

export {
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
  type TareAppliesTo,
} from "./master-normalize";
export { formatKgInput, parseKg, roundKg };

/**
 * What a challan type does. The firm names and numbers its own types; the app
 * only needs to know which one sends yarn, which one delivers it and which one
 * is paper alone (`custom`).
 */
export const CHALLAN_TYPES = ["job_work", "delivery", "custom"] as const;
export type ChallanType = (typeof CHALLAN_TYPES)[number];
/** The kinds stored as `challan` records; `job_work` has its own record. */
export type DispatchChallanType = Exclude<ChallanType, "job_work">;

export const CHALLAN_TYPE_LABELS: Readonly<Record<ChallanType, string>> = {
  job_work: "Job work",
  delivery: "Delivery",
  custom: "Print only",
};

export const MAX_CHALLAN_TYPE_NAME_LENGTH = 80;
/** Highest starting number a type accepts, leaving room to count on. */
export const MAX_CHALLAN_START_NUMBER = 999_999_999;

export const MAX_SERIES_PREFIX_LENGTH = 24;
export const MAX_SERIES_SUFFIX_LENGTH = 24;
/**
 * Longest formatted operation number a record schema accepts: 24-character
 * prefix, one separator, a 16-digit safe-integer sequence, and a 24-character
 * suffix. The stored server sequence fits in fewer digits, leaving headroom.
 */
export const MAX_OPERATION_NUMBER_LENGTH = 80;

/**
 * Formats a challan number: the optional prefix, the running number, then the
 * optional suffix. A blank prefix prints the bare number (`1`, `1/26`). A
 * prefix that does not end in `-` or `/` gets a hyphen, so `KS` and `KS-` both
 * print `KS-1`, and `KS/` prints `KS/1`.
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

/**
 * Reads the running number back out of a printed challan number, or null when
 * the number was printed in another format.
 */
export function readOperationNumber(
  challanNo: string,
  prefix: string,
  suffix = "",
): number | null {
  const [head, tail] = formatOperationNumber(
    prefix,
    0,
    `\u0000${suffix}`,
  ).split("0\u0000");
  if (head === undefined || tail === undefined) return null;
  if (!challanNo.startsWith(head) || !challanNo.endsWith(tail)) return null;
  const middle = challanNo.slice(head.length, challanNo.length - tail.length);
  if (!/^[1-9]\d*$/.test(middle)) return null;
  const value = Number(middle);
  return Number.isSafeInteger(value) ? value : null;
}

/** A challan type as the firm set it up, with the number it gives out next. */
export type ChallanTypeSetting = {
  id: string;
  name: string;
  challanType: ChallanType;
  prefix: string;
  suffix: string;
  /** Printed under the rows; blank prints no terms block. */
  terms: string;
  resetOnFinancialYear: boolean;
  /** The next running number for the asked date, and how it will print. */
  nextNumber: number;
  nextChallanNo: string;
};

export type ChallanSortKey = "date" | "challanNo" | "partyName" | "netKg";
export type OperationCursor = {
  scope: string;
  id: string;
  date: string;
  value?: string | number | null;
};

export type ChallanSummary = {
  total: number;
  count: number;
  totalRows: number;
  totalNetKg: number;
};

export type ChallanRegisterCriteria = {
  company: string;
  q?: string;
  first?: string;
  last?: string;
  /** One of the firm's own types. */
  typeId?: string;
  challanType?: ChallanType;
  sort: ChallanSortKey;
  direction: "asc" | "desc";
};

export type TareRowInput = {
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
  mode: "direct" | "formula" | "zero";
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
 * One tare calculation for challan rows and receive rows.
 * A direct override (non-null lessKg) uses the typed lessKg but still
 * computes the formula so edit mode can offer "Use formula". Otherwise the
 * header tareItems and the row baseTareKg make the tare. Per-row items count
 * once even with blank or zero cones.
 */
export function tareBreakdown(
  row: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
): TareBreakdown {
  const grossKg = parseKg(row.grossKg);
  const cones = parseCones(row.cones);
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

export const OPERATION_KINDS = ["challan", "job_work"] as const;
export type OperationKind = (typeof OPERATION_KINDS)[number];
