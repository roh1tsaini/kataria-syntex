import { istCalendarParts, roundJobKg } from "./job-work-core";

export const WORKER_SHORTAGE_SETTLEMENT_SCOPE =
  "job-work.reconciliation.settlement";

const collapseQualityWhitespace = (value: string) =>
  value.trim().replace(/\s+/g, " ");

/** Clean display label for a quality: trimmed, single-spaced, original case. */
export function reconciliationQualityLabel(
  denier: string | null | undefined,
): string {
  const cleaned = collapseQualityWhitespace(denier ?? "");
  return cleaned || "Unspecified";
}

/**
 * Case-insensitive grouping key for a quality, so "300ds" and "300DS" are one
 * row. The label above keeps the clean spelling for display.
 */
export function normalizeReconciliationQualityKey(
  denier: string | null | undefined,
): string {
  const cleaned = collapseQualityWhitespace(denier ?? "");
  if (!cleaned || cleaned.toLowerCase() === "unspecified") return "Unspecified";
  return cleaned.toLowerCase();
}

export function isYearMonth(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return year >= 2000 && year <= 2100 && month >= 1 && month <= 12;
}

export function currentYearMonth(now = new Date()): string {
  const { year, month } = istCalendarParts(now);
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function reconciliationMonthBounds(month: string): {
  startDate: string;
  endDateExclusive: string;
  label: string;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw new Error(`Invalid reconciliation month: ${month}`);
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  if (monthNum < 1 || monthNum > 12)
    throw new Error(`Invalid reconciliation month: ${month}`);
  const startDate = `${match[1]}-${match[2]}-01`;
  const nextYear = monthNum === 12 ? year + 1 : year;
  const nextMonth = monthNum === 12 ? 1 : monthNum + 1;
  const endDateExclusive = `${String(nextYear).padStart(4, "0")}-${String(
    nextMonth,
  ).padStart(2, "0")}-01`;
  const label = new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, monthNum - 1, 1)));
  return { startDate, endDateExclusive, label };
}

/**
 * Signed difference against our calculated weight (dyer minus ours).
 * Null means the dyer's figure has not been entered yet.
 */
export function dyerWeightDifferenceKg(
  dyerKg: number | null | undefined,
  ourKg: number,
): number | null {
  if (dyerKg === null || dyerKg === undefined || !Number.isFinite(dyerKg))
    return null;
  return roundJobKg(dyerKg - ourKg);
}

/**
 * Monthly conservation balance per quality for a dyer:
 * Closing = Opening + Out + Gain + SurplusSettled - Returned - ShortageSettled.
 * Gain yarn (moisture/oil/process gain) and settled monthly shortages live
 * explicitly in the movement identity without modifying original sends or
 * inventing fake return weights.
 */
export function computeStatementClosingKg(values: {
  openingKg: number;
  outKg: number;
  returnedKg: number;
  gainKg: number;
  shortageSettledKg: number;
  surplusSettledKg: number;
}): number {
  return roundJobKg(
    values.openingKg +
      values.outKg +
      values.gainKg +
      values.surplusSettledKg -
      values.returnedKg -
      values.shortageSettledKg,
  );
}

export function csvEscapeCell(
  value: string | number | boolean | null | undefined,
): string {
  if (value === null || value === undefined) return "";
  const raw = String(value);
  // A leading formula character in text would run as a formula when the CSV
  // is opened in a spreadsheet. Prefix it; genuine numbers stay numeric.
  const guarded =
    typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(guarded)
    ? `"${guarded.replace(/"/g, '""')}"`
    : guarded;
}
