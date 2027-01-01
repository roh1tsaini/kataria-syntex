import { tareItemFormulaKg, type TareAppliesTo } from "./master-normalize";
import type { TareItemSnapshot } from "./tare-item";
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
/** The most boxes one challan, or one job work lot, can hold. */
export const MAX_CHALLAN_BOXES = 100;
export const MAX_JOB_WORK_LOTS = 50;

/** Highest number someone may type, leaving room to count on. */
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
  const { head, tail } = numberAffixes(prefix, suffix);
  return `${head}${sequence}${tail}`;
}

/** What prints before and after the running number. */
export function numberAffixes(
  prefix: string,
  suffix = "",
): { head: string; tail: string } {
  const head = prefix.trim();
  const separator = head && !/[-/]$/.test(head) ? "-" : "";
  return { head: `${head}${separator}`, tail: suffix.trim() };
}

/** The first number from `from` up that is not in `used`. */
export function firstFreeNumber(from: number, used: Iterable<number>): number {
  const taken = new Set(used);
  let next = from;
  while (taken.has(next)) next += 1;
  return next;
}

/** The challan that already holds a number, as the message names it. */
export type ChallanNumberHolder = {
  challanNo: string;
  /** The party or the job worker. */
  name: string;
  date: string;
  /** It is in the Recycle bin, which still holds its number. */
  deleted: boolean;
};

/** What one typed number would do, before the challan is saved. */
export type ChallanNumberCheck = {
  /** Another challan with this number, or null when it is free. */
  holder: ChallanNumberHolder | null;
  /** The number the type gives out next. */
  next: number;
  /** The first free number after the typed one. */
  after: number;
};

/**
 * Reads the running number back out of a printed challan number, or null when
 * the number was printed in another format.
 */
export function readOperationNumber(
  challanNo: string,
  prefix: string,
  suffix = "",
): number | null {
  const { head, tail } = numberAffixes(prefix, suffix);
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
  /** Each series that holds a challan, before any search or filter. The name is
   *  the one on its newest challan, for a type that has since been deleted. */
  types: { typeId: string; typeName: string; count: number }[];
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

/** What a row is called on the printed challan. It changes nothing else. */
export const PACK_TYPES = ["box", "bag"] as const;
export type PackType = (typeof PACK_TYPES)[number];
export const PACK_TYPE_LABELS: Record<PackType, string> = {
  box: "Box",
  bag: "Bag",
};

/** What someone types for one box, and the tare items it leaves out. */
export type TareRowInput = {
  cones: string | number;
  grossKg: string;
  packingTareKg?: string;
  skipTareIds?: readonly string[];
};

type TareBreakdownItem = {
  id: string;
  label: string;
  weightKg: number;
  appliesTo: TareAppliesTo;
  /** Left out of this row, so it deducts nothing here. */
  skipped: boolean;
  totalKg: number;
};

export type TareBreakdown = {
  cones: number;
  grossKg: number;
  packingTareKg: number;
  items: TareBreakdownItem[];
  /** Every tare item that applies, together. */
  itemsKg: number;
  /** Packing tare plus the items: what is deducted from gross. */
  lessKg: number;
  netKg: number;
};

function parseCones(value: string | number): number {
  const cones = typeof value === "number" ? value : Number(value);
  return Number.isFinite(cones) && cones > 0 ? cones : 0;
}

/**
 * The one tare calculation for every challan. Total tare is the packing tare
 * plus each tare item the row does not leave out.
 */
export function tareBreakdown(
  row: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
): TareBreakdown {
  const grossKg = parseKg(row.grossKg);
  const cones = parseCones(row.cones);
  const packingTareKg = roundKg(parseKg(row.packingTareKg));
  const items = tareItems.map((item): TareBreakdownItem => {
    const skipped = row.skipTareIds?.includes(item.id) ?? false;
    return {
      id: item.id,
      label: item.label,
      weightKg: item.weightKg,
      appliesTo: item.appliesTo,
      skipped,
      totalKg: skipped ? 0 : tareItemFormulaKg(item, cones),
    };
  });
  const itemsKg = roundKg(items.reduce((sum, item) => sum + item.totalKg, 0));
  const lessKg = roundKg(packingTareKg + itemsKg);
  return {
    cones,
    grossKg,
    packingTareKg,
    items,
    itemsKg,
    lessKg,
    netKg: roundKg(grossKg - lessKg),
  };
}

export function challanRowWeights(
  row: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
) {
  const { grossKg, lessKg, netKg } = tareBreakdown(row, tareItems);
  return { grossKg, lessKg, netKg };
}

/** A box whose gross is blank was never weighed, so its net stays unknown. */
export function boxNetKg(
  row: TareRowInput,
  tareItems: readonly TareItemSnapshot[] = [],
): number | null {
  const typed = row.grossKg.trim();
  if (!typed || !Number.isFinite(Number(typed))) return null;
  return tareBreakdown(row, tareItems).netKg;
}

const OPERATION_KINDS = ["challan", "job_work"] as const;
export type OperationKind = (typeof OPERATION_KINDS)[number];
