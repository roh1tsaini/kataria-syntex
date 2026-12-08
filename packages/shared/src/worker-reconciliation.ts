import {
  array,
  boolean,
  discriminatedUnion,
  literal,
  number,
  strictObject,
  string,
  enum as zEnum,
} from "zod";
import type { output as ZodOutput } from "zod";
import { roundJobKg } from "./job-work-core";
import {
  computeStatementClosingKg,
  csvEscapeCell,
  dyerWeightDifferenceKg,
  isYearMonth,
  normalizeReconciliationQualityKey,
  reconciliationMonthBounds,
  reconciliationQualityLabel,
} from "./worker-reconciliation-core";

export * from "./worker-reconciliation-core";

const id = string().trim().min(1).max(36).toLowerCase();
const uuid = string()
  .uuid()
  .transform((value) => value.toLowerCase());
const safeInt = number().int().safe().min(0);
const calendarDate = string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected calendar date YYYY-MM-DD.")
  .refine((value) => {
    const [yearText, monthText, dayText] = value.split("-");
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const utc = new Date(Date.UTC(year, month - 1, day));
    return (
      utc.getUTCFullYear() === year &&
      utc.getUTCMonth() === month - 1 &&
      utc.getUTCDate() === day
    );
  }, "Expected a real calendar date.");

const yearMonthSchema = string()
  .trim()
  .refine(isYearMonth, "Use month format YYYY-MM.");

function hasSafeGramPrecision(value: number): boolean {
  const grams = value * 1000;
  const roundedGrams = Math.round(grams);
  return (
    Number.isSafeInteger(roundedGrams) &&
    Math.abs(grams - roundedGrams) <=
      Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
  );
}

const nonnegativeKg = number()
  .finite()
  .min(0)
  .max(100_000_000)
  .refine(hasSafeGramPrecision, "Use safe weights to three decimal places.");
const positiveKg = nonnegativeKg.min(0.001);
const signedKg = number()
  .finite()
  .min(-100_000_000)
  .max(100_000_000)
  .refine(hasSafeGramPrecision, "Use safe weights to three decimal places.");

function isCanonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  const time = date.getTime();
  return Number.isSafeInteger(time) && date.toISOString() === value;
}

const canonicalTimestamp = string().refine(
  isCanonicalTimestamp,
  "Expected a canonical UTC ISO timestamp.",
);

function optionalText(maxLength: number) {
  return string()
    .trim()
    .max(maxLength)
    .nullable()
    .optional()
    .transform((value) => (value && value.length > 0 ? value : null));
}

export const statementQualityRowSchema = strictObject({
  quality: string().trim().min(1).max(60),
  openingKg: signedKg,
  outKg: nonnegativeKg,
  allowanceKg: nonnegativeKg,
  returnedKg: nonnegativeKg,
  unweighedReturnCount: safeInt,
  priorUnweighedReturnCount: safeInt,
  gainKg: nonnegativeKg,
  shortageSettledKg: nonnegativeKg,
  surplusSettledKg: nonnegativeKg,
  closingKg: signedKg,
  sendCount: safeInt,
  returnCount: safeInt,
  settlementCount: safeInt,
  dyerOutKg: nonnegativeKg.nullable(),
  dyerReturnedKg: nonnegativeKg.nullable(),
  dyerGainKg: nonnegativeKg.nullable(),
  dyerClosingKg: signedKg.nullable(),
  diffOutKg: signedKg.nullable(),
  diffReturnedKg: signedKg.nullable(),
  diffClosingKg: signedKg.nullable(),
});
export type StatementQualityRow = ZodOutput<typeof statementQualityRowSchema>;

export const statementSendRowSchema = strictObject({
  id,
  number: string().trim().min(1).max(40),
  date: calendarDate,
  quality: string().trim().min(1).max(60),
  denier: string().max(60).nullable(),
  lotNo: string().max(40).nullable(),
  material: zEnum(["raw", "soft"]),
  netKg: positiveKg,
  allowanceKg: nonnegativeKg.nullable(),
  expectedReturnKg: positiveKg,
  pendingKg: nonnegativeKg,
  closed: boolean(),
});
export type StatementSendRow = ZodOutput<typeof statementSendRowSchema>;

export const statementReturnRowSchema = strictObject({
  arrivalId: id,
  outputId: id,
  date: calendarDate,
  challanNo: string().max(40).nullable(),
  workerInvoiceNo: string().max(60).nullable(),
  quality: string().trim().min(1).max(60),
  denier: string().max(60).nullable(),
  lotNo: string().max(40).nullable(),
  colorId: id.nullable(),
  shadeLabel: string().max(120).nullable(),
  netKg: positiveKg.nullable(),
  gainKg: positiveKg.nullable(),
  qcStatus: zEnum(["unchecked", "good", "failed"]),
  matchingStatus: zEnum(["needs_matching", "partly_matched", "matched"]),
  recovered: boolean(),
  sendNumbers: array(string()),
});
export type StatementReturnRow = ZodOutput<typeof statementReturnRowSchema>;

export const workerMonthlySettlementRecordSchema = strictObject({
  id,
  companyId: id,
  workerId: id,
  month: yearMonthSchema,
  quality: string().trim().min(1).max(60),
  colorId: id.nullable(),
  shadeLabel: string().max(120).nullable(),
  kind: zEnum(["shortage", "surplus"]),
  kg: positiveKg,
  notes: string().max(1000).nullable(),
  status: zEnum(["active", "reversed"]),
  revision: number().int().safe().min(1),
  createdBy: id,
  updatedBy: id,
  createdAt: canonicalTimestamp,
  updatedAt: canonicalTimestamp,
});
export type WorkerMonthlySettlementRecord = ZodOutput<
  typeof workerMonthlySettlementRecordSchema
>;

export const workerMonthlySettlementEventSchema = strictObject({
  id,
  settlementId: id,
  month: yearMonthSchema,
  quality: string().trim().min(1).max(60),
  kind: zEnum(["settle", "reverse"]),
  settlementKind: zEnum(["shortage", "surplus"]),
  kg: positiveKg,
  notes: string().max(1000).nullable(),
  userId: id,
  userName: string().max(120),
  at: canonicalTimestamp,
});
export type WorkerMonthlySettlementEvent = ZodOutput<
  typeof workerMonthlySettlementEventSchema
>;

export const dyerQualityFigureSchema = strictObject({
  quality: string().trim().min(1).max(60),
  dyerOutKg: nonnegativeKg.nullable(),
  dyerReturnedKg: nonnegativeKg.nullable(),
  dyerGainKg: nonnegativeKg.nullable(),
  dyerClosingKg: signedKg.nullable(),
});
export type DyerQualityFigure = ZodOutput<typeof dyerQualityFigureSchema>;

export const dyerComparisonRecordSchema = strictObject({
  dyerReportNo: string().max(80).nullable(),
  dyerInvoiceNos: string().max(400).nullable(),
  dyerOpeningKg: signedKg.nullable(),
  dyerOutKg: nonnegativeKg.nullable(),
  dyerReturnedKg: nonnegativeKg.nullable(),
  dyerOilKg: nonnegativeKg.nullable(),
  dyerGainKg: nonnegativeKg.nullable(),
  dyerShortageKg: nonnegativeKg.nullable(),
  dyerClosingKg: signedKg.nullable(),
  notes: string().max(1000).nullable(),
  qualityFigures: array(dyerQualityFigureSchema),
  updatedBy: id.nullable(),
  updatedAt: canonicalTimestamp.nullable(),
  differences: strictObject({
    openingKg: signedKg.nullable(),
    outKg: signedKg.nullable(),
    returnedKg: signedKg.nullable(),
    gainKg: signedKg.nullable(),
    shortageKg: signedKg.nullable(),
    closingKg: signedKg.nullable(),
  }),
});
export type DyerComparisonRecord = ZodOutput<typeof dyerComparisonRecordSchema>;

export const workerMonthlyStatementTotalsSchema = strictObject({
  openingKg: signedKg,
  outKg: nonnegativeKg,
  allowanceKg: nonnegativeKg,
  returnedKg: nonnegativeKg,
  unweighedReturnCount: safeInt,
  priorUnweighedReturnCount: safeInt,
  gainKg: nonnegativeKg,
  shortageSettledKg: nonnegativeKg,
  surplusSettledKg: nonnegativeKg,
  closingKg: signedKg,
  sendCount: safeInt,
  returnCount: safeInt,
  settlementCount: safeInt,
});

export const workerMonthlyStatementSchema = strictObject({
  companyId: id,
  workerId: id,
  workerName: string().trim().min(1).max(160),
  workerShortCode: string().max(40),
  workerCity: string().max(120),
  workerGstin: string().max(32),
  month: yearMonthSchema,
  monthLabel: string().trim().min(1).max(40),
  qualities: array(statementQualityRowSchema),
  totals: workerMonthlyStatementTotalsSchema,
  sends: array(statementSendRowSchema),
  returns: array(statementReturnRowSchema),
  detectedInvoices: array(string()),
  detectedChallans: array(string()),
  settlements: array(workerMonthlySettlementRecordSchema),
  settlementEvents: array(workerMonthlySettlementEventSchema),
  dyerComparison: dyerComparisonRecordSchema,
});
export type WorkerMonthlyStatement = ZodOutput<
  typeof workerMonthlyStatementSchema
>;

export const statementWorkerSummarySchema = strictObject({
  workerId: id,
  workerName: string().trim().min(1).max(160),
  shortCode: string().max(40),
  city: string().max(120),
  openingKg: signedKg,
  outKg: nonnegativeKg,
  returnedKg: nonnegativeKg,
  gainKg: nonnegativeKg,
  shortageSettledKg: nonnegativeKg,
  closingKg: signedKg,
  sendCount: safeInt,
  returnCount: safeInt,
  settlementCount: safeInt,
  hasDyerFigures: boolean(),
});
export type StatementWorkerSummary = ZodOutput<
  typeof statementWorkerSummarySchema
>;

export const workerReconciliationResponseSchema = strictObject({
  companyId: id,
  month: yearMonthSchema,
  monthLabel: string().trim().min(1).max(40),
  selectedWorkerId: id.nullable(),
  workers: array(statementWorkerSummarySchema),
  statement: workerMonthlyStatementSchema.nullable(),
});
export type WorkerReconciliationResponse = ZodOutput<
  typeof workerReconciliationResponseSchema
>;

export const workerReconciliationQuerySchema = strictObject({
  company: id,
  month: yearMonthSchema,
  workerId: id.optional(),
});
export type WorkerReconciliationQuery = ZodOutput<
  typeof workerReconciliationQuerySchema
>;

export const dyerComparisonUpsertSchema = strictObject({
  companyId: id,
  workerId: id,
  month: yearMonthSchema,
  dyerReportNo: optionalText(80),
  dyerInvoiceNos: optionalText(400),
  dyerOpeningKg: signedKg.nullable(),
  dyerOutKg: nonnegativeKg.nullable(),
  dyerReturnedKg: nonnegativeKg.nullable(),
  dyerOilKg: nonnegativeKg.nullable(),
  dyerGainKg: nonnegativeKg.nullable(),
  dyerShortageKg: nonnegativeKg.nullable(),
  dyerClosingKg: signedKg.nullable(),
  notes: optionalText(1000),
  qualityFigures: array(dyerQualityFigureSchema).max(100).default([]),
});
export type DyerComparisonUpsertInput = ZodOutput<
  typeof dyerComparisonUpsertSchema
>;

export const dyerComparisonSaveResultSchema = strictObject({
  statement: workerMonthlyStatementSchema,
});
export type DyerComparisonSaveResult = ZodOutput<
  typeof dyerComparisonSaveResultSchema
>;

export const workerMonthlySettlementActionSchema = discriminatedUnion("kind", [
  strictObject({
    kind: literal("settle"),
    id: uuid,
    companyId: id,
    workerId: id,
    month: yearMonthSchema,
    quality: string().trim().min(1).max(60),
    colorId: id.nullable().default(null),
    settlementKind: zEnum(["shortage", "surplus"]),
    kg: positiveKg,
    notes: optionalText(1000),
  }),
  strictObject({
    kind: literal("reverse"),
    companyId: id,
    workerId: id,
    settlementId: uuid,
    expectedRevision: number().int().safe().min(1),
    notes: string().trim().min(2).max(1000),
  }),
]);
export type WorkerMonthlySettlementAction = ZodOutput<
  typeof workerMonthlySettlementActionSchema
>;

export const workerMonthlySettlementResultSchema = strictObject({
  operationId: uuid,
  settlement: workerMonthlySettlementRecordSchema,
  event: workerMonthlySettlementEventSchema,
});
export type WorkerMonthlySettlementResult = ZodOutput<
  typeof workerMonthlySettlementResultSchema
>;

export type MonthlyStatementAssemblyInput = {
  companyId: string;
  workerId: string;
  workerName: string;
  workerShortCode: string;
  workerCity: string;
  workerGstin: string;
  month: string;
  baseOpenings: ReadonlyArray<{ quality: string; openingKg: number }>;
  priorSends: ReadonlyArray<{ quality: string; netKg: number }>;
  priorReturns: ReadonlyArray<{
    quality: string;
    netKg: number | null;
    gainKg: number | null;
  }>;
  priorSettlements: ReadonlyArray<{
    quality: string;
    kind: "shortage" | "surplus";
    kg: number;
    status: "active" | "reversed";
  }>;
  monthSends: readonly StatementSendRow[];
  monthReturns: readonly StatementReturnRow[];
  monthSettlements: readonly WorkerMonthlySettlementRecord[];
  settlementEvents: readonly WorkerMonthlySettlementEvent[];
  savedDyerComparison: {
    dyerReportNo: string | null;
    dyerInvoiceNos: string | null;
    dyerOpeningKg: number | null;
    dyerOutKg: number | null;
    dyerReturnedKg: number | null;
    dyerOilKg: number | null;
    dyerGainKg: number | null;
    dyerShortageKg: number | null;
    dyerClosingKg: number | null;
    notes: string | null;
    qualityFigures: readonly DyerQualityFigure[];
    updatedBy: string | null;
    updatedAt: string | null;
  } | null;
};

type QualityAccumulator = {
  qualityLabel: string;
  baseOpeningKg: number;
  priorOutKg: number;
  priorReturnedKg: number;
  priorUnweighedReturnCount: number;
  priorGainKg: number;
  priorShortageKg: number;
  priorSurplusKg: number;
  outKg: number;
  allowanceKg: number;
  returnedKg: number;
  unweighedReturnCount: number;
  gainKg: number;
  shortageSettledKg: number;
  surplusSettledKg: number;
  sendCount: number;
  returnCount: number;
  settlementCount: number;
};

function blankAccumulator(): QualityAccumulator {
  return {
    qualityLabel: "",
    baseOpeningKg: 0,
    priorOutKg: 0,
    priorReturnedKg: 0,
    priorUnweighedReturnCount: 0,
    priorGainKg: 0,
    priorShortageKg: 0,
    priorSurplusKg: 0,
    outKg: 0,
    allowanceKg: 0,
    returnedKg: 0,
    unweighedReturnCount: 0,
    gainKg: 0,
    shortageSettledKg: 0,
    surplusSettledKg: 0,
    sendCount: 0,
    returnCount: 0,
    settlementCount: 0,
  };
}

function qualityOrder(a: string, b: string): number {
  if (a === b) return 0;
  if (a.toLowerCase() === "unspecified") return 1;
  if (b.toLowerCase() === "unspecified") return -1;
  return a.localeCompare(b, "en-IN", { numeric: true });
}

export function buildWorkerMonthlyStatement(
  input: MonthlyStatementAssemblyInput,
): WorkerMonthlyStatement {
  const { label: monthLabel } = reconciliationMonthBounds(input.month);
  const byQuality = new Map<string, QualityAccumulator>();
  const get = (qualityKey: string): QualityAccumulator => {
    const normalized = normalizeReconciliationQualityKey(qualityKey);
    const existing = byQuality.get(normalized);
    if (existing) return existing;
    const created = blankAccumulator();
    created.qualityLabel = reconciliationQualityLabel(qualityKey);
    byQuality.set(normalized, created);
    return created;
  };

  for (const row of input.baseOpenings)
    get(row.quality).baseOpeningKg = roundJobKg(
      get(row.quality).baseOpeningKg + row.openingKg,
    );
  for (const row of input.priorSends)
    get(row.quality).priorOutKg = roundJobKg(
      get(row.quality).priorOutKg + row.netKg,
    );
  for (const row of input.priorReturns) {
    const acc = get(row.quality);
    if (row.netKg !== null)
      acc.priorReturnedKg = roundJobKg(acc.priorReturnedKg + row.netKg);
    else acc.priorUnweighedReturnCount += 1;
    if (row.gainKg !== null)
      acc.priorGainKg = roundJobKg(acc.priorGainKg + row.gainKg);
  }
  for (const row of input.priorSettlements) {
    if (row.status !== "active") continue;
    const acc = get(row.quality);
    if (row.kind === "shortage")
      acc.priorShortageKg = roundJobKg(acc.priorShortageKg + row.kg);
    else acc.priorSurplusKg = roundJobKg(acc.priorSurplusKg + row.kg);
  }

  for (const row of input.monthSends) {
    const acc = get(row.quality);
    acc.outKg = roundJobKg(acc.outKg + row.netKg);
    acc.allowanceKg = roundJobKg(acc.allowanceKg + (row.allowanceKg ?? 0));
    acc.sendCount += 1;
  }
  for (const row of input.monthReturns) {
    const acc = get(row.quality);
    if (row.netKg === null) acc.unweighedReturnCount += 1;
    else acc.returnedKg = roundJobKg(acc.returnedKg + row.netKg);
    if (row.gainKg !== null) acc.gainKg = roundJobKg(acc.gainKg + row.gainKg);
    acc.returnCount += 1;
  }
  for (const row of input.monthSettlements) {
    if (row.status !== "active") continue;
    const acc = get(row.quality);
    if (row.kind === "shortage")
      acc.shortageSettledKg = roundJobKg(acc.shortageSettledKg + row.kg);
    else acc.surplusSettledKg = roundJobKg(acc.surplusSettledKg + row.kg);
    acc.settlementCount += 1;
  }

  const dyerQualityByKey = new Map<string, DyerQualityFigure>();
  for (const fig of input.savedDyerComparison?.qualityFigures ?? []) {
    const normalized = normalizeReconciliationQualityKey(fig.quality);
    const acc = get(fig.quality);
    dyerQualityByKey.set(normalized, { ...fig, quality: acc.qualityLabel });
  }

  const qualities: StatementQualityRow[] = [...byQuality.entries()]
    .sort(([a], [b]) => qualityOrder(a, b))
    .map(([quality, acc]) => {
      const openingKg = computeStatementClosingKg({
        openingKg: acc.baseOpeningKg,
        outKg: acc.priorOutKg,
        returnedKg: acc.priorReturnedKg,
        gainKg: acc.priorGainKg,
        shortageSettledKg: acc.priorShortageKg,
        surplusSettledKg: acc.priorSurplusKg,
      });
      const closingKg = computeStatementClosingKg({
        openingKg,
        outKg: acc.outKg,
        returnedKg: acc.returnedKg,
        gainKg: acc.gainKg,
        shortageSettledKg: acc.shortageSettledKg,
        surplusSettledKg: acc.surplusSettledKg,
      });
      const dyer = dyerQualityByKey.get(quality);
      return {
        quality: acc.qualityLabel,
        openingKg,
        outKg: acc.outKg,
        allowanceKg: acc.allowanceKg,
        returnedKg: acc.returnedKg,
        unweighedReturnCount: acc.unweighedReturnCount,
        priorUnweighedReturnCount: acc.priorUnweighedReturnCount,
        gainKg: acc.gainKg,
        shortageSettledKg: acc.shortageSettledKg,
        surplusSettledKg: acc.surplusSettledKg,
        closingKg,
        sendCount: acc.sendCount,
        returnCount: acc.returnCount,
        settlementCount: acc.settlementCount,
        dyerOutKg: dyer?.dyerOutKg ?? null,
        dyerReturnedKg: dyer?.dyerReturnedKg ?? null,
        dyerGainKg: dyer?.dyerGainKg ?? null,
        dyerClosingKg: dyer?.dyerClosingKg ?? null,
        diffOutKg: dyerWeightDifferenceKg(dyer?.dyerOutKg, acc.outKg),
        diffReturnedKg: dyerWeightDifferenceKg(
          dyer?.dyerReturnedKg,
          acc.returnedKg,
        ),
        diffClosingKg: dyerWeightDifferenceKg(dyer?.dyerClosingKg, closingKg),
      };
    });

  const totals = qualities.reduce(
    (sum, row) => ({
      openingKg: roundJobKg(sum.openingKg + row.openingKg),
      outKg: roundJobKg(sum.outKg + row.outKg),
      allowanceKg: roundJobKg(sum.allowanceKg + row.allowanceKg),
      returnedKg: roundJobKg(sum.returnedKg + row.returnedKg),
      unweighedReturnCount: sum.unweighedReturnCount + row.unweighedReturnCount,
      priorUnweighedReturnCount:
        sum.priorUnweighedReturnCount + row.priorUnweighedReturnCount,
      gainKg: roundJobKg(sum.gainKg + row.gainKg),
      shortageSettledKg: roundJobKg(
        sum.shortageSettledKg + row.shortageSettledKg,
      ),
      surplusSettledKg: roundJobKg(sum.surplusSettledKg + row.surplusSettledKg),
      closingKg: roundJobKg(sum.closingKg + row.closingKg),
      sendCount: sum.sendCount + row.sendCount,
      returnCount: sum.returnCount + row.returnCount,
      settlementCount: sum.settlementCount + row.settlementCount,
    }),
    {
      openingKg: 0,
      outKg: 0,
      allowanceKg: 0,
      returnedKg: 0,
      unweighedReturnCount: 0,
      priorUnweighedReturnCount: 0,
      gainKg: 0,
      shortageSettledKg: 0,
      surplusSettledKg: 0,
      closingKg: 0,
      sendCount: 0,
      returnCount: 0,
      settlementCount: 0,
    },
  );

  const saved = input.savedDyerComparison;
  const dyerComparison: DyerComparisonRecord = {
    dyerReportNo: saved?.dyerReportNo ?? null,
    dyerInvoiceNos: saved?.dyerInvoiceNos ?? null,
    dyerOpeningKg: saved?.dyerOpeningKg ?? null,
    dyerOutKg: saved?.dyerOutKg ?? null,
    dyerReturnedKg: saved?.dyerReturnedKg ?? null,
    dyerOilKg: saved?.dyerOilKg ?? null,
    dyerGainKg: saved?.dyerGainKg ?? null,
    dyerShortageKg: saved?.dyerShortageKg ?? null,
    dyerClosingKg: saved?.dyerClosingKg ?? null,
    notes: saved?.notes ?? null,
    qualityFigures: [...dyerQualityByKey.values()].sort((a, b) =>
      qualityOrder(a.quality, b.quality),
    ),
    updatedBy: saved?.updatedBy ?? null,
    updatedAt: saved?.updatedAt ?? null,
    differences: {
      openingKg: dyerWeightDifferenceKg(saved?.dyerOpeningKg, totals.openingKg),
      outKg: dyerWeightDifferenceKg(saved?.dyerOutKg, totals.outKg),
      returnedKg: dyerWeightDifferenceKg(
        saved?.dyerReturnedKg,
        totals.returnedKg,
      ),
      gainKg: dyerWeightDifferenceKg(saved?.dyerGainKg, totals.gainKg),
      shortageKg: dyerWeightDifferenceKg(
        saved?.dyerShortageKg,
        totals.shortageSettledKg,
      ),
      closingKg: dyerWeightDifferenceKg(saved?.dyerClosingKg, totals.closingKg),
    },
  };

  const detectedInvoices = [
    ...new Set(
      input.monthReturns
        .map((row) => row.workerInvoiceNo?.trim() ?? "")
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b, "en-IN", { numeric: true }));

  const detectedChallans = [
    ...new Set(
      input.monthReturns
        .map((row) => row.challanNo?.trim() ?? "")
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b, "en-IN", { numeric: true }));

  return workerMonthlyStatementSchema.parse({
    companyId: input.companyId,
    workerId: input.workerId,
    workerName: input.workerName,
    workerShortCode: input.workerShortCode,
    workerCity: input.workerCity,
    workerGstin: input.workerGstin,
    month: input.month,
    monthLabel,
    qualities,
    totals,
    sends: input.monthSends,
    returns: input.monthReturns,
    detectedInvoices,
    detectedChallans,
    settlements: input.monthSettlements,
    settlementEvents: input.settlementEvents,
    dyerComparison,
  });
}

export function workerMonthlyStatementCsv(
  statement: WorkerMonthlyStatement,
): string {
  const lines: string[] = [];
  lines.push(
    [
      "Month",
      "Worker",
      "Section",
      "Date",
      "Reference",
      "Worker Invoice",
      "Quality",
      "Shade / Type",
      "Opening kg",
      "Out kg",
      "Returned kg",
      "Gain kg",
      "Shortage settled kg",
      "Surplus settled kg",
      "Closing kg",
      "Dyer reported kg",
      "Difference (Dyer - Ours) kg",
    ]
      .map(csvEscapeCell)
      .join(","),
  );

  for (const row of statement.qualities) {
    lines.push(
      [
        statement.month,
        statement.workerName,
        "Quality summary",
        "",
        "",
        statement.dyerComparison.dyerInvoiceNos ?? "",
        row.quality,
        "",
        row.openingKg,
        row.outKg,
        row.returnedKg,
        row.gainKg,
        row.shortageSettledKg,
        row.surplusSettledKg,
        row.closingKg,
        row.dyerClosingKg ?? "",
        row.diffClosingKg ?? "",
      ]
        .map(csvEscapeCell)
        .join(","),
    );
  }

  for (const send of statement.sends) {
    lines.push(
      [
        statement.month,
        statement.workerName,
        "Our send",
        send.date,
        send.number,
        "",
        send.quality,
        send.lotNo ?? "",
        "",
        send.netKg,
        "",
        "",
        "",
        "",
        "",
        "",
        "",
      ]
        .map(csvEscapeCell)
        .join(","),
    );
  }

  for (const ret of statement.returns) {
    lines.push(
      [
        statement.month,
        statement.workerName,
        "Worker return",
        ret.date,
        ret.challanNo ?? "",
        ret.workerInvoiceNo ?? "",
        ret.quality,
        ret.shadeLabel ?? ret.lotNo ?? "",
        "",
        "",
        ret.netKg ?? "",
        ret.gainKg ?? "",
        "",
        "",
        "",
        "",
        "",
      ]
        .map(csvEscapeCell)
        .join(","),
    );
  }

  for (const settlement of statement.settlements) {
    lines.push(
      [
        statement.month,
        statement.workerName,
        `Settlement (${settlement.status})`,
        settlement.updatedAt.slice(0, 10),
        settlement.id,
        "",
        settlement.quality,
        settlement.shadeLabel ?? settlement.kind,
        "",
        "",
        "",
        "",
        settlement.kind === "shortage" ? settlement.kg : "",
        settlement.kind === "surplus" ? settlement.kg : "",
        "",
        "",
        "",
      ]
        .map(csvEscapeCell)
        .join(","),
    );
  }

  return `${lines.join("\r\n")}\r\n`;
}
