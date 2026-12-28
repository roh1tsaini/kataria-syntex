import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import {
  financialYearKey,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import {
  CHALLAN_SERIES,
  CHALLAN_SERIES_LABELS,
  JOB_WORK_SERIES,
  JOB_WORK_SERIES_LABELS,
  challanRowWeights,
  formatOperationNumber,
} from "@kataria-syntex/shared/challan-core";
import {
  challanRecordSchema,
  challanSeriesSchema,
  operationRequestResultSchema,
  type ChallanRecord,
} from "@kataria-syntex/shared/challan";
import {
  DC_BOX_COUNTER,
  LOT_COUNTER,
  isReservedSeriesCode,
} from "@kataria-syntex/shared/flow-core";
import { jobWorkRecordSchema } from "@kataria-syntex/shared/job-work-flow";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type {
  ChallanSave,
  ChallanSeriesSettingsSave,
  OperationRecords,
} from "@kataria-syntex/shared/challan";
import type {
  ChallanRegisterCriteria,
  ChallanSeriesSetting,
  ChallanType,
  JobWorkRegisterCriteria,
  OperationCursor,
  OperationKind,
  OperationSummary,
} from "@kataria-syntex/shared/challan-core";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import {
  colors,
  companies,
  challanDrafts,
  deliveryLines,
  jobWorkLots,
  operationRecords,
  operationSequences,
  operationSeriesSettings,
  orderLines,
  orders,
  parties,
} from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import {
  containsWord,
  REGISTER_BATCH,
  registerAfter,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { executeStockOperation, OperationError } from "../lib/stock-operation";
import { validateDeliveryLocation, validateJobWorker } from "./job-work";
import {
  assertCustomChallanStandalone,
  assertSeriesCodeAvailable,
  buildChallanRecord,
  RegisterError,
} from "./operation-register-rules";
import type { OperationRecord } from "./operation-register-rules";
import {
  challanChanges,
  challanHistory,
  seriesSettingHistory,
} from "./challan-history";
import { lockDraftForConversion } from "./challan-drafts";
import { bumpReservedCounterPast, takeReservedCounter } from "./flow-counters";
import { historyActor, recordHistory, type HistoryRecord } from "./history";
import { jobWorkHistory, jobWorkTitle } from "./job-work-history";
import {
  assertJobWorkRecordDeletable,
  recalculateOrderLineProgress,
  reopenLinesFinishedBy,
  syncChallanFinishedLines,
  syncDeliveryLinesDeletion,
  syncJobWorkLotsDeletion,
} from "./job-work-flow";

type Row = typeof operationRecords.$inferSelect;

const RECYCLE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const recordSchemas = {
  challan: challanRecordSchema,
  job_work: jobWorkRecordSchema,
} as const;

function decode<K extends OperationKind>(
  kind: K,
  row: Pick<Row, "data">,
): OperationRecords[K];
function decode(kind: OperationKind, row: Pick<Row, "data">): OperationRecord {
  const schema = recordSchemas[kind];
  try {
    return schema.parse(JSON.parse(row.data)) as OperationRecord;
  } catch {
    // Stored record JSON is written only from validated records, so a row
    // that no longer parses is corruption, not a client error.
    throw new OperationError("operation_corrupt", 500);
  }
}

function safeDecodeOperationRecord<K extends OperationKind>(
  kind: K,
  row: Pick<Row, "data">,
): OperationRecords[K] | null {
  try {
    const parsed = recordSchemas[kind].safeParse(JSON.parse(row.data));
    return parsed.success ? (parsed.data as OperationRecords[K]) : null;
  } catch {
    return null;
  }
}

function operationSearchWord(kind: OperationKind, word: string) {
  if (kind === "challan") {
    return containsWord(
      word,
      operationRecords.date,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.partyName'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.deliveryLocationLabel'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.customHeading'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.remarks'))`,
      sql`cast(json_extract(${operationRecords.data}, '$.rows[*].lotNo') as char)`,
      sql`cast(json_extract(${operationRecords.data}, '$.rows[*].boxNo') as char)`,
      sql`cast(json_extract(${operationRecords.data}, '$.rows[*].denier') as char)`,
      sql`cast(json_extract(${operationRecords.data}, '$.rows[*].colorLabel') as char)`,
    );
  }
  return containsWord(
    word,
    operationRecords.date,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerName'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.deliveryLocationLabel'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.remarks'))`,
    sql`cast(json_extract(${operationRecords.data}, '$.lots[*].lotNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.lots[*].denier') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.lots[*].colorLabel') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.lots[*].boxes[*].boxNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.lots[*].allocations[*].orderNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.lots[*].allocations[*].partyName') as char)`,
  );
}

export async function listOperationRecords<K extends OperationKind>(
  db: Database,
  kind: K,
  criteria: ChallanRegisterCriteria | JobWorkRegisterCriteria,
  scope: string,
  cursor?: OperationCursor,
) {
  const base = and(
    eq(operationRecords.kind, kind),
    eq(operationRecords.companyId, criteria.company),
    isNull(operationRecords.deletedAt),
  );
  const challanCriteria =
    kind === "challan" ? (criteria as ChallanRegisterCriteria) : null;
  const jobWorkCriteria =
    kind === "job_work" ? (criteria as JobWorkRegisterCriteria) : null;
  const matching = and(
    base,
    criteria.first ? gte(operationRecords.date, criteria.first) : undefined,
    criteria.last ? lte(operationRecords.date, criteria.last) : undefined,
    challanCriteria?.challanType
      ? sql`json_unquote(json_extract(${operationRecords.data}, '$.challanType')) = ${challanCriteria.challanType}`
      : undefined,
    jobWorkCriteria?.worker
      ? sql`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerId')) = ${jobWorkCriteria.worker}`
      : undefined,
    ...registerWords(criteria.q).map((word) => operationSearchWord(kind, word)),
  );
  const netKgExpr = sql<number>`cast(coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), 0) as double)`;
  const sortField =
    criteria.sort === "netKg"
      ? netKgExpr
      : criteria.sort === "challanNo"
        ? sql<
            string | null
          >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))), '')`
        : criteria.sort === "partyName"
          ? sql<
              string | null
            >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.partyName'))), '')`
          : criteria.sort === "jobWorkerName"
            ? sql<
                string | null
              >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerName'))), '')`
            : operationRecords.date;
  const nullable = criteria.sort !== "date" && criteria.sort !== "netKg";
  const sameDateTie = sql`${operationRecords.id} < ${cursor?.id ?? ""}`;
  const otherDateTie = or(
    sql`${operationRecords.date} < ${cursor?.date ?? ""}`,
    and(
      eq(operationRecords.date, cursor?.date ?? ""),
      sql`${operationRecords.id} < ${cursor?.id ?? ""}`,
    ),
  );
  const cursorPredicate = cursor
    ? registerAfter(
        sortField,
        criteria.direction,
        criteria.sort === "date" ? cursor.date : (cursor.value ?? null),
        criteria.sort === "date" ? sameDateTie : otherDateTie,
        nullable,
      )
    : undefined;

  const [rows, totals, matched] = await Promise.all([
    db
      .select({
        row: operationRecords,
        cursorValue: sql<string | number | null>`${sortField}`,
      })
      .from(operationRecords)
      .where(and(matching, cursorPredicate))
      .orderBy(
        ...registerOrder(sortField, criteria.direction, nullable),
        ...(criteria.sort === "date" ? [] : [desc(operationRecords.date)]),
        desc(operationRecords.id),
      )
      .limit(REGISTER_BATCH + 1),
    db.select({ total: count() }).from(operationRecords).where(base),
    kind === "challan"
      ? db
          .select({
            count: count(),
            totalRows:
              sql<number>`coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalRows'), 0) as signed)), 0)`.mapWith(
                Number,
              ),
            totalNetKg:
              sql<number>`round(coalesce(sum(${netKgExpr}), 0), 3)`.mapWith(
                Number,
              ),
          })
          .from(operationRecords)
          .where(matching)
      : db
          .select({
            count: count(),
            totalLots:
              sql<number>`coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalLots'), 0) as signed)), 0)`.mapWith(
                Number,
              ),
            totalBoxes:
              sql<number>`coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalBoxes'), 0) as signed)), 0)`.mapWith(
                Number,
              ),
            totalCones:
              sql<number>`coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalCones'), 0) as signed)), 0)`.mapWith(
                Number,
              ),
            totalNetKg:
              sql<number>`round(coalesce(sum(${netKgExpr}), 0), 3)`.mapWith(
                Number,
              ),
          })
          .from(operationRecords)
          .where(matching),
  ]);

  const page = rows.slice(0, REGISTER_BATCH);
  const last = page.at(-1);
  type MatchedAggregate = {
    count: number;
    totalRows?: number;
    totalLots?: number;
    totalBoxes?: number;
    totalCones?: number;
    totalNetKg?: number;
  };
  const total = totals[0]?.total ?? 0;
  let summary: OperationSummary[K];
  if (totals[0] && (matched as MatchedAggregate[])[0]) {
    summary = {
      total,
      ...(matched as MatchedAggregate[])[0],
    } as OperationSummary[K];
  } else {
    summary = (
      kind === "challan"
        ? { total: 0, count: 0, totalRows: 0, totalNetKg: 0 }
        : {
            total: 0,
            count: 0,
            totalLots: 0,
            totalBoxes: 0,
            totalCones: 0,
            totalNetKg: 0,
          }
    ) as OperationSummary[K];
  }

  const records: OperationRecord[] = page.flatMap((item) => {
    const record = safeDecodeOperationRecord(kind, item.row);
    return record ? [record] : [];
  });
  return {
    records: records as OperationRecords[K][],
    summary,
    next:
      last && rows.length > REGISTER_BATCH
        ? {
            scope,
            id: last.row.id,
            date: last.row.date,
            value: last.cursorValue,
          }
        : null,
  };
}

async function getOperationRecord<K extends OperationKind>(
  db: Db,
  kind: K,
  company: string,
  id: string,
) {
  const [row] = await db
    .select()
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, id),
        eq(operationRecords.kind, kind),
        eq(operationRecords.companyId, company),
        isNull(operationRecords.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new RegisterError("not_found", 404);
  return decode(kind, row);
}

export async function getOperationRecordDetail<K extends OperationKind>(
  db: Database,
  kind: K,
  company: string,
  id: string,
) {
  const record: OperationRecord = await getOperationRecord(
    db,
    kind,
    company,
    id,
  );
  return {
    record: record as OperationRecords[K],
  };
}

function todayIstIso(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function financialYearDateBounds(iso: string): { first: string; last: string } {
  const key = financialYearKey(iso) || financialYearKey(todayIstIso());
  const start = Number(key.slice(0, 4));
  return { first: `${start}-04-01`, last: `${start + 1}-03-31` };
}

type StoredSeriesNumber = {
  series: string;
  number: number;
  financialYear: string;
  date: string;
};

type SeriesFormat = { prefix: string; suffix: string };

/** Extracts the running number from a document number in one series format. */
function parseSeriesNumber(
  documentNo: string,
  format: SeriesFormat,
): number | null {
  const head = format.prefix.trim();
  const separator = head && !/[-/]$/.test(head) ? "-" : "";
  const start = `${head}${separator}`;
  const tail = format.suffix.trim();
  if (!documentNo.startsWith(start) || !documentNo.endsWith(tail)) return null;
  if (documentNo.length < start.length + tail.length) return null;
  const middle = documentNo.slice(
    start.length,
    tail ? documentNo.length - tail.length : documentNo.length,
  );
  if (!/^\d+$/.test(middle)) return null;
  const number = Number(middle);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * Reads one stored document's series and running number for recovery. A
 * corrupt legacy row is skipped instead of failing every later save or read.
 */
function readStoredSeriesNumber(
  data: string,
  formatFor: (series: string) => SeriesFormat,
): StoredSeriesNumber | null {
  try {
    const value = JSON.parse(data) as Record<string, unknown>;
    const challanNo =
      typeof value.challanNo === "string" ? value.challanNo : "";
    const series =
      typeof value.seriesCode === "string" && value.seriesCode
        ? value.seriesCode
        : "";
    if (!series || !challanNo) return null;
    const number =
      parseSeriesNumber(challanNo, formatFor(series)) ??
      parseSeriesNumber(challanNo, { prefix: series, suffix: "" });
    if (number === null) return null;
    return {
      series,
      number,
      financialYear:
        typeof value.financialYear === "string" ? value.financialYear : "",
      date: typeof value.date === "string" ? value.date : "",
    };
  } catch {
    return null;
  }
}

type SeriesConfig = SeriesFormat & { reset: boolean };

async function seriesConfig(
  db: Db,
  company: string,
  series: string,
  lock = false,
): Promise<SeriesConfig> {
  const query = db
    .select({
      reset: operationSeriesSettings.resetOnFinancialYear,
      prefix: operationSeriesSettings.prefix,
      suffix: operationSeriesSettings.suffix,
    })
    .from(operationSeriesSettings)
    .where(
      and(
        eq(operationSeriesSettings.companyId, company),
        eq(operationSeriesSettings.series, series),
      ),
    )
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  return {
    reset: Boolean(row?.reset),
    prefix: row?.prefix ?? series,
    suffix: row?.suffix ?? "",
  };
}

async function nextSequenceForSeries(
  db: Db,
  company: string,
  series: string,
  resetOnFinancialYear: boolean,
  date: string,
  format: SeriesFormat,
  lock = false,
): Promise<number> {
  const fyBucket = resetOnFinancialYear ? financialYearKey(date) : "";
  const counter = db
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(
      and(
        eq(operationSequences.scope, company),
        eq(operationSequences.series, series),
        eq(operationSequences.financialYear, fyBucket),
      ),
    )
    .limit(1);
  const [row] = await (lock ? counter.for("update") : counter);
  if (row) return row.next;
  // No counter row yet (legacy series, or numbering mode just switched):
  // seed from the highest number already issued instead of restarting at 1.
  // The scan is bounded to this series, and to the financial year when the
  // series resets yearly.
  const { first, last } = financialYearDateBounds(date);
  const issuedYear = sql<
    string | null
  >`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`;
  const yearCondition = or(
    eq(issuedYear, financialYearLabel(date)),
    and(
      or(isNull(issuedYear), eq(issuedYear, "")),
      gte(operationRecords.date, first),
      lte(operationRecords.date, last),
    ),
  );
  const issued = db
    .select({ data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        series === JOB_WORK_SERIES.send
          ? eq(operationRecords.kind, "job_work")
          : eq(operationRecords.kind, "challan"),
        eq(operationRecords.companyId, company),
        resetOnFinancialYear ? yearCondition : undefined,
        series === JOB_WORK_SERIES.send
          ? undefined
          : sql`json_unquote(json_extract(${operationRecords.data}, '$.seriesCode')) = ${series}`,
      ),
    );
  const existing = await (lock ? issued.for("update") : issued);
  let maxSeq = 0;
  for (const item of existing) {
    const parsed = readStoredSeriesNumber(item.data, (issuedSeries) =>
      issuedSeries === series ? format : { prefix: issuedSeries, suffix: "" },
    );
    if (!parsed || parsed.series !== series) continue;
    if (parsed.number > maxSeq) maxSeq = parsed.number;
  }
  return maxSeq + 1;
}

export async function listChallanSeriesSettings(
  db: Db,
  company: string,
  date = todayIstIso(),
): Promise<ChallanSeriesSetting[]> {
  const settingRows = await db
    .select()
    .from(operationSeriesSettings)
    .where(eq(operationSeriesSettings.companyId, company));
  const seriesCodeExpr = sql<string>`json_unquote(json_extract(${operationRecords.data}, '$.seriesCode'))`;
  const issuedSeriesRows = await db
    .select({
      seriesCode: seriesCodeExpr,
      challanType: sql<
        string | null
      >`min(json_unquote(json_extract(${operationRecords.data}, '$.challanType')))`.as(
        "challan_type",
      ),
      customHeading: sql<
        string | null
      >`min(json_unquote(json_extract(${operationRecords.data}, '$.customHeading')))`.as(
        "custom_heading",
      ),
    })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "challan"),
        eq(operationRecords.companyId, company),
      ),
    )
    .groupBy(seriesCodeExpr);
  const sequenceRows = await db
    .select()
    .from(operationSequences)
    .where(eq(operationSequences.scope, company));

  const resets = new Map(
    settingRows.map((row) => [row.series, Boolean(row.resetOnFinancialYear)]),
  );
  const stored = new Map(
    settingRows.map((row) => [
      row.series,
      {
        label: row.label ?? "",
        challanType: row.challanType ?? "",
        terms: row.terms ?? "",
        prefix: row.prefix,
        suffix: row.suffix,
      },
    ]),
  );
  const BUILT_IN_TYPES: ReadonlyMap<string, ChallanType> = new Map([
    [CHALLAN_SERIES.delivery, "delivery"],
    [CHALLAN_SERIES.custom, "custom"],
    [JOB_WORK_SERIES.send, "custom"],
  ]);
  const meta = new Map<
    string,
    { challanType: ChallanType | null; label: string; isCustom: boolean }
  >([
    [
      CHALLAN_SERIES.delivery,
      {
        challanType: "delivery",
        label: CHALLAN_SERIES_LABELS.delivery,
        isCustom: false,
      },
    ],
    [
      CHALLAN_SERIES.custom,
      {
        challanType: "custom",
        label: CHALLAN_SERIES_LABELS.custom,
        isCustom: false,
      },
    ],
    [
      JOB_WORK_SERIES.send,
      {
        challanType: "custom",
        label: JOB_WORK_SERIES_LABELS.send,
        isCustom: false,
      },
    ],
  ]);

  for (const row of issuedSeriesRows) {
    if (
      row.seriesCode &&
      !isReservedSeriesCode(row.seriesCode) &&
      !meta.has(row.seriesCode) &&
      challanSeriesSchema.safeParse(row.seriesCode).success
    ) {
      meta.set(row.seriesCode, {
        challanType:
          row.challanType === "delivery" || row.challanType === "custom"
            ? row.challanType
            : "custom",
        label: row.customHeading || row.seriesCode,
        isCustom: true,
      });
    }
  }
  for (const row of settingRows) {
    if (
      !isReservedSeriesCode(row.series) &&
      !meta.has(row.series) &&
      challanSeriesSchema.safeParse(row.series).success
    ) {
      const savedType = stored.get(row.series)?.challanType;
      meta.set(row.series, {
        challanType:
          savedType === "delivery" || savedType === "custom" ? savedType : null,
        label: stored.get(row.series)?.label || row.series,
        isCustom: true,
      });
    }
  }
  for (const row of sequenceRows) {
    if (
      !isReservedSeriesCode(row.series) &&
      !meta.has(row.series) &&
      challanSeriesSchema.safeParse(row.series).success
    ) {
      meta.set(row.series, {
        challanType: null,
        label: row.series,
        isCustom: true,
      });
    }
  }

  // Stored label and challanType refine custom series; built-ins keep their
  // own type and label whatever the stored row says.
  for (const [series, info] of meta) {
    const saved = stored.get(series);
    if (!saved) continue;
    if (info.isCustom) {
      if (saved.label) info.label = saved.label;
      if (saved.challanType === "delivery" || saved.challanType === "custom") {
        info.challanType = saved.challanType;
      }
    }
  }

  const financialYear = financialYearLabel(date);
  const year = financialYearKey(date);
  const nextBySeries = new Map(
    sequenceRows
      .filter(
        (row) => row.financialYear === (resets.get(row.series) ? year : ""),
      )
      .map((row) => [row.series, row.nextNumber]),
  );
  // Series without a counter row for this bucket fall back to the highest
  // number already issued. One grouped read answers all of them: a transaction
  // here must never query once per series.
  const scannedSeries = [...meta.keys()].filter(
    (series) => nextBySeries.get(series) === undefined,
  );
  const scannedSeriesSet = new Set(scannedSeries);
  const maxIssued = new Map<string, number>();
  const formatOf = (series: string): SeriesFormat => {
    const saved = stored.get(series);
    return {
      prefix: saved?.prefix ?? series,
      suffix: saved?.suffix ?? "",
    };
  };
  const readIssued = (rows: { data: string }[]) => {
    for (const item of rows) {
      const parsed = readStoredSeriesNumber(item.data, formatOf);
      if (!parsed || !scannedSeriesSet.has(parsed.series)) continue;
      if (
        (resets.get(parsed.series) ?? false) &&
        (parsed.financialYear || financialYearLabel(parsed.date)) !==
          financialYear
      )
        continue;
      if (parsed.number > (maxIssued.get(parsed.series) ?? 0))
        maxIssued.set(parsed.series, parsed.number);
    }
  };
  const scannedChallans = scannedSeries.filter(
    (series) => series !== JOB_WORK_SERIES.send,
  );
  const scannedJobWork = scannedSeries.filter(
    (series) => series === JOB_WORK_SERIES.send,
  );
  if (scannedChallans.length) {
    const issued = await db
      .select({ data: operationRecords.data })
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.kind, "challan"),
          eq(operationRecords.companyId, company),
          inArray(seriesCodeExpr, scannedChallans),
        ),
      );
    readIssued(issued);
  }
  if (scannedJobWork.length) {
    const issued = await db
      .select({ data: operationRecords.data })
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.kind, "job_work"),
          eq(operationRecords.companyId, company),
        ),
      );
    readIssued(issued);
  }
  const results: ChallanSeriesSetting[] = [];
  for (const [series, info] of meta) {
    const resetOnFinancialYear = resets.get(series) ?? false;
    const next = nextBySeries.get(series) ?? (maxIssued.get(series) ?? 0) + 1;
    const format = formatOf(series);
    results.push({
      series,
      challanType: info.isCustom
        ? info.challanType
        : (BUILT_IN_TYPES.get(series) ?? null),
      label: info.label,
      terms: stored.get(series)?.terms ?? "",
      prefix: format.prefix,
      suffix: format.suffix,
      isCustom: info.isCustom,
      resetOnFinancialYear,
      financialYear,
      nextNumber: formatOperationNumber(format.prefix, next, format.suffix),
    });
  }
  return results;
}

export async function saveChallanSeriesSettings(
  db: Database,
  auth: Actor,
  input: ChallanSeriesSettingsSave,
): Promise<ChallanSeriesSetting[]> {
  await businessTransaction(db, auth, async (tx) => {
    if (input.settings.some((item) => isReservedSeriesCode(item.series))) {
      throw new RegisterError("invalid_request", 400);
    }
    await lockOperationCompany(tx, input.companyId);
    const now = new Date().toISOString();
    if (input.settings.length) {
      const stored = await tx
        .select()
        .from(operationSeriesSettings)
        .where(eq(operationSeriesSettings.companyId, input.companyId));
      await tx
        .insert(operationSeriesSettings)
        .values(
          input.settings.map((item) => ({
            companyId: input.companyId,
            series: item.series,
            resetOnFinancialYear: item.resetOnFinancialYear ? 1 : 0,
            label: item.label || null,
            challanType: item.challanType ?? null,
            terms: item.terms || null,
            prefix: item.prefix === undefined ? null : item.prefix,
            suffix: item.suffix || null,
            updatedAt: now,
          })),
        )
        .onDuplicateKeyUpdate({
          set: {
            resetOnFinancialYear: sql`values(${sql.identifier(operationSeriesSettings.resetOnFinancialYear.name)})`,
            label: sql`values(${sql.identifier(operationSeriesSettings.label.name)})`,
            challanType: sql`values(${sql.identifier(operationSeriesSettings.challanType.name)})`,
            terms: sql`values(${sql.identifier(operationSeriesSettings.terms.name)})`,
            prefix: sql`case when values(${sql.identifier(operationSeriesSettings.prefix.name)}) is null then ${sql.identifier(operationSeriesSettings.prefix.name)} else values(${sql.identifier(operationSeriesSettings.prefix.name)}) end`,
            suffix: sql`values(${sql.identifier(operationSeriesSettings.suffix.name)})`,
            updatedAt: now,
          },
        });
      await recordHistory(
        tx,
        historyActor(auth),
        seriesSettingHistory(input.companyId, stored, input.settings),
      );
    }
  });
  // The settings read runs after commit: a read failure leaves the save
  // committed while the route reports an error, and concurrent saves can
  // interleave across the read. Settings saves are rare, so the shorter
  // transaction is the accepted tradeoff.
  return listChallanSeriesSettings(db, input.companyId);
}

async function allocate(
  tx: Transaction,
  scope: string,
  series: string,
  count: number,
  financialYear = "",
  initialNext = 1,
) {
  await tx
    .insert(operationSequences)
    .values({ scope, series, financialYear, nextNumber: initialNext })
    .onDuplicateKeyUpdate({ set: { scope } });
  const predicate = and(
    eq(operationSequences.scope, scope),
    eq(operationSequences.series, series),
    eq(operationSequences.financialYear, financialYear),
  );
  const [row] = await tx
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(predicate)
    .for("update");
  if (!row || row.next + count > 2_147_483_647) {
    throw new RegisterError("operation_number_unavailable");
  }
  await tx
    .update(operationSequences)
    .set({ nextNumber: row.next + count })
    .where(predicate);
  return row.next;
}

/** Both counters retain issued numbers when the firm switches numbering modes. */
async function rememberChallanNumber(
  tx: Transaction,
  scope: string,
  series: string,
  financialYear: string,
  number: number,
) {
  const nextNumber = number + 1;
  await tx
    .insert(operationSequences)
    .values({ scope, series, financialYear, nextNumber })
    .onDuplicateKeyUpdate({
      set: {
        nextNumber: sql`greatest(${operationSequences.nextNumber}, ${nextNumber})`,
      },
    });
}

type ReferenceOptions = {
  allowDeletedParty?: boolean;
  allowDeletedColors?: boolean;
  allowedDeletedColorIds?: ReadonlySet<string>;
};

async function validateReferenceColors(
  tx: Transaction,
  colorIds: readonly (string | null)[],
  options: ReferenceOptions = {},
) {
  const ids = [...new Set(colorIds.flatMap((id) => (id ? [id] : [])))].sort();
  if (!ids.length) return;
  const rows = await tx
    .select({ id: colors.id, deletedAt: colors.deletedAt })
    .from(colors)
    .where(inArray(colors.id, ids))
    .orderBy(asc(colors.id))
    .for("update");
  const deletedAtById = new Map(rows.map((row) => [row.id, row.deletedAt]));
  if (
    ids.some((id) => {
      if (!deletedAtById.has(id)) return true;
      const deletedAt = deletedAtById.get(id);
      if (deletedAt == null) return false;
      if (options.allowDeletedColors) return false;
      return !options.allowedDeletedColorIds?.has(id);
    })
  ) {
    throw new RegisterError("invalid_request", 400);
  }
}

/**
 * Reference locks follow one order on every save and restore path, matching
 * reference validation: colors first (sorted by id inside the helper), then
 * every party sorted by id, then locations.
 */
async function validateChallanReferences(
  tx: Transaction,
  fields: Pick<
    ChallanSave["fields"],
    "partyId" | "deliveryLocationId" | "rows"
  >,
  options: ReferenceOptions & {
    allowMissingLocation?: boolean;
    fallbackLocationLabel?: string;
  } = {},
) {
  const colorIds = fields.rows.flatMap((row) =>
    row.colorId ? [row.colorId] : [],
  );
  await validateReferenceColors(tx, colorIds, options);

  const partyIds = [fields.partyId];
  const partyRows = await tx
    .select({
      id: parties.id,
      name: parties.name,
    })
    .from(parties)
    .where(
      options.allowDeletedParty
        ? inArray(parties.id, partyIds)
        : and(inArray(parties.id, partyIds), isNull(parties.deletedAt)),
    )
    .orderBy(asc(parties.id))
    .for("update");
  if (partyRows.length !== partyIds.length) {
    throw new RegisterError("invalid_request", 400);
  }
  const partyById = new Map(partyRows.map((row) => [row.id, row]));
  const party = partyById.get(fields.partyId);
  if (!party) throw new RegisterError("invalid_request", 400);

  const location = await validateDeliveryLocation(
    tx,
    fields.partyId,
    fields.deliveryLocationId,
    {
      allowMissing: options.allowMissingLocation,
      fallbackLabel: options.fallbackLocationLabel,
    },
  );

  return {
    partyName: party.name,
    deliveryLocationLabel: location.address,
  };
}

type Save = { kind: "challan"; input: ChallanSave };

/** Names for order links the edit removed, which the save did not read. */
async function addMissingOrderNames(
  tx: Transaction,
  rows: ChallanRecord["rows"],
  names: Map<string, string>,
): Promise<void> {
  const lineIds = [
    ...new Set(
      rows.flatMap((row) =>
        row.orderLineId && !names.has(row.orderLineId) ? [row.orderLineId] : [],
      ),
    ),
  ];
  if (lineIds.length) {
    const found = await tx
      .select({
        id: orderLines.id,
        position: orderLines.position,
        number: orders.number,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(inArray(orderLines.id, lineIds));
    for (const line of found) names.set(line.id, orderRowName(line));
  }
  const orderIds = [
    ...new Set(
      rows.flatMap((row) =>
        !row.orderLineId && row.orderId && !names.has(row.orderId)
          ? [row.orderId]
          : [],
      ),
    ),
  ];
  if (orderIds.length) {
    const found = await tx
      .select({ id: orders.id, number: orders.number })
      .from(orders)
      .where(inArray(orders.id, orderIds));
    for (const order of found)
      names.set(order.id, formatOrderNumber(order.number));
  }
}

const orderRowName = (line: { number: number; position: number }) =>
  `${formatOrderNumber(line.number)} row ${line.position + 1}`;

async function lockOperationCompany(tx: Transaction, company: string) {
  const [knownCompany] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, company), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!knownCompany) throw new RegisterError("not_found", 404);
}

export function saveOperationRecord(
  db: Database,
  auth: Actor,
  save: Save,
  id: string | null,
  operation: StockOperationReference,
) {
  const { kind, input } = save;
  return businessTransaction(db, auth, (tx) =>
    executeStockOperation(
      tx,
      {
        ...operation,
        userId: auth.userId,
        scope: `${kind}.save`,
        payload: { id, input },
      },
      operationRequestResultSchema,
      async () => {
        if ((id === null) !== (input.revision === null)) {
          throw new RegisterError("invalid_request", 400);
        }
        const company = input.fields.companyId;
        await lockOperationCompany(tx, company);
        const draftId =
          "draftId" in save.input ? (save.input.draftId ?? null) : null;
        if (draftId && id !== null) {
          throw new RegisterError("invalid_request", 400);
        }
        const draft = draftId
          ? await lockDraftForConversion(tx, company, draftId, kind)
          : null;
        const current = id ? await lockRecord(tx, kind, id, company) : null;
        const previous = current ? decode(kind, current) : null;
        if (current?.deletedAt) throw new RegisterError("not_found", 404);
        if (previous && previous.revision !== input.revision) {
          throw new RegisterError("operation_revision_changed");
        }
        const recordId = id ?? crypto.randomUUID();
        const now = new Date().toISOString();
        let record: OperationRecord;
        let pendingDeliveryRows: (typeof deliveryLines.$inferInsert)[] | null =
          null;
        let pendingFinishLineIds: string[] | null = null;
        const history: HistoryRecord[] = [];
        if (save.kind === "challan") {
          const old =
            previous && "challanNo" in previous && "challanType" in previous
              ? previous
              : null;
          const fields = save.input.fields;
          assertCustomChallanStandalone(fields);
          assertSeriesCodeAvailable(fields.seriesCode, old?.seriesCode);
          const resolved = await validateChallanReferences(tx, fields, {
            allowDeletedParty: old?.partyId === fields.partyId,
            allowMissingLocation:
              old !== null &&
              old.partyId === fields.partyId &&
              fields.deliveryLocationId !== null &&
              old.deliveryLocationId === fields.deliveryLocationId,
            fallbackLocationLabel: old?.deliveryLocationLabel,
            allowedDeletedColorIds: old
              ? new Set(
                  old.rows.flatMap((row) => (row.colorId ? [row.colorId] : [])),
                )
              : new Set(),
          });

          const rowOrderIds = [
            ...new Set(
              fields.rows.flatMap((row) => (row.orderId ? [row.orderId] : [])),
            ),
          ];
          const rowLineIds = [
            ...new Set(
              fields.rows.flatMap((row) =>
                row.orderLineId ? [row.orderLineId] : [],
              ),
            ),
          ];
          const rowLotIds = [
            ...new Set(
              fields.rows.flatMap((row) => (row.lotId ? [row.lotId] : [])),
            ),
          ];
          const orderPartyMap = new Map<string, string>();
          const orderNames = new Map<string, string>();
          if (rowOrderIds.length) {
            const orderRows = await tx
              .select({
                id: orders.id,
                partyId: orders.partyId,
                number: orders.number,
              })
              .from(orders)
              .where(
                and(
                  inArray(orders.id, rowOrderIds),
                  eq(orders.companyId, company),
                  isNull(orders.deletedAt),
                ),
              );
            if (orderRows.length !== rowOrderIds.length) {
              throw new RegisterError("invalid_request", 400);
            }
            for (const o of orderRows) {
              if (o.partyId !== fields.partyId) {
                throw new RegisterError("invalid_request", 400);
              }
              orderPartyMap.set(o.id, o.partyId);
              orderNames.set(o.id, formatOrderNumber(o.number));
            }
          }
          const lineToOrderMap = new Map<string, string>();
          if (rowLineIds.length) {
            const lineRows = await tx
              .select({
                id: orderLines.id,
                orderId: orderLines.orderId,
                partyId: orders.partyId,
                position: orderLines.position,
                number: orders.number,
              })
              .from(orderLines)
              .innerJoin(orders, eq(orders.id, orderLines.orderId))
              .where(
                and(
                  inArray(orderLines.id, rowLineIds),
                  eq(orders.companyId, company),
                  isNull(orders.deletedAt),
                ),
              );
            if (lineRows.length !== rowLineIds.length) {
              throw new RegisterError("invalid_request", 400);
            }
            for (const l of lineRows) {
              if (l.partyId !== fields.partyId) {
                throw new RegisterError("invalid_request", 400);
              }
              lineToOrderMap.set(l.id, l.orderId);
              orderNames.set(l.id, orderRowName(l));
            }
          }
          const lotNoMap = new Map<string, string>();
          if (rowLotIds.length) {
            const lotRows = await tx
              .select({ id: jobWorkLots.id, lotNo: jobWorkLots.lotNo })
              .from(jobWorkLots)
              .where(
                and(
                  inArray(jobWorkLots.id, rowLotIds),
                  eq(jobWorkLots.companyId, company),
                  isNull(jobWorkLots.deletedAt),
                ),
              );
            if (lotRows.length !== rowLotIds.length) {
              throw new RegisterError("invalid_request", 400);
            }
            for (const l of lotRows) lotNoMap.set(l.id, l.lotNo);
          }

          const numberedRows = [];
          const autoLotByKey = new Map<string, string>();
          for (const row of fields.rows) {
            let orderId = row.orderId ?? null;
            const orderLineId = row.orderLineId ?? null;
            const lotId = row.lotId ?? null;
            if (orderLineId) {
              const ownerOrderId = lineToOrderMap.get(orderLineId);
              if (!ownerOrderId)
                throw new RegisterError("invalid_request", 400);
              if (orderId && orderId !== ownerOrderId) {
                throw new RegisterError("invalid_request", 400);
              }
              orderId = ownerOrderId;
            }
            if (orderId && !orderPartyMap.has(orderId) && !orderLineId) {
              throw new RegisterError("invalid_request", 400);
            }
            let lotNo = row.lotNo.trim();
            if (!lotNo) {
              if (lotId && lotNoMap.has(lotId)) {
                lotNo = lotNoMap.get(lotId) ?? "";
              } else {
                const lotKey = row.lotKey?.trim() || null;
                const shared = lotKey ? autoLotByKey.get(lotKey) : undefined;
                if (shared) {
                  lotNo = shared;
                } else {
                  lotNo = String(
                    await takeReservedCounter(tx, company, LOT_COUNTER, 1),
                  );
                  if (lotKey) autoLotByKey.set(lotKey, lotNo);
                }
              }
            } else {
              await bumpReservedCounterPast(tx, company, LOT_COUNTER, lotNo);
            }
            let boxNo = row.boxNo.trim();
            if (!boxNo) {
              boxNo = String(
                await takeReservedCounter(tx, company, DC_BOX_COUNTER, 1),
              );
            } else {
              await bumpReservedCounterPast(tx, company, DC_BOX_COUNTER, boxNo);
            }
            numberedRows.push({
              ...row,
              boxNo,
              lotNo,
              orderId,
              orderLineId,
              lotId,
              lotKey: null,
            });
          }

          let number = old?.challanNo;
          if (!number) {
            const config = await seriesConfig(
              tx,
              company,
              fields.seriesCode,
              true,
            );
            const reset = config.reset;
            const year = financialYearKey(fields.date);
            const fyBucket = reset ? year : "";
            const initialNext = await nextSequenceForSeries(
              tx,
              company,
              fields.seriesCode,
              reset,
              fields.date,
              config,
              true,
            );
            const assigned = await allocate(
              tx,
              company,
              fields.seriesCode,
              1,
              fyBucket,
              initialNext,
            );
            await rememberChallanNumber(
              tx,
              company,
              fields.seriesCode,
              reset ? "" : year,
              assigned,
            );
            number = formatOperationNumber(
              config.prefix,
              assigned,
              config.suffix,
            );
          }
          record = buildChallanRecord(
            {
              ...save.input,
              fields: {
                ...fields,
                ...resolved,
                rows: numberedRows,
              },
            },
            old,
            recordId,
            now,
            number,
          );
          if (old) await addMissingOrderNames(tx, old.rows, orderNames);
          history.push(
            challanHistory(
              old ? "edited" : "added",
              record,
              old ? challanChanges(old, record, orderNames) : undefined,
            ),
          );
          if (fields.challanType === "delivery") {
            const computedWeights = numberedRows.map((row) =>
              challanRowWeights(row, fields.tareItems),
            );
            pendingDeliveryRows = numberedRows.map((row, idx) => ({
              id: crypto.randomUUID(),
              recordId,
              companyId: company,
              orderId: row.orderId,
              orderLineId: row.orderLineId,
              lotId: row.lotId,
              cones: row.cones ? Number(row.cones) : null,
              netKg: computedWeights[idx]?.netKg ?? 0,
              deletedAt: null,
            }));
            pendingFinishLineIds = save.input.finishLineIds ?? [];
          }
        } else {
          throw new RegisterError("invalid_request", 400);
        }
        const values = {
          date: record.date,
          data: JSON.stringify(record),
          updatedAt: now,
        };
        if (id) {
          await tx
            .update(operationRecords)
            .set(values)
            .where(eq(operationRecords.id, id));
        } else {
          await tx
            .insert(operationRecords)
            .values({ ...values, id: recordId, companyId: company, kind });
        }
        if (pendingDeliveryRows !== null) {
          const prevDeliveryRows = id
            ? await tx
                .select({ orderLineId: deliveryLines.orderLineId })
                .from(deliveryLines)
                .where(eq(deliveryLines.recordId, recordId))
            : [];
          await tx
            .delete(deliveryLines)
            .where(eq(deliveryLines.recordId, recordId));
          if (pendingDeliveryRows.length) {
            await tx.insert(deliveryLines).values(pendingDeliveryRows);
          }
          const deliveryLineIds = [
            ...new Set([
              ...prevDeliveryRows.flatMap((row) =>
                row.orderLineId ? [row.orderLineId] : [],
              ),
              ...pendingDeliveryRows.flatMap((row) =>
                row.orderLineId ? [row.orderLineId] : [],
              ),
            ]),
          ];
          if (deliveryLineIds.length) {
            await recalculateOrderLineProgress(
              tx,
              company,
              deliveryLineIds,
              now,
            );
          }
        }
        if (pendingFinishLineIds !== null) {
          history.push(
            ...(await syncChallanFinishedLines(
              tx,
              company,
              recordId,
              pendingFinishLineIds,
              now,
            )),
          );
        }
        if (draft) {
          await tx
            .delete(challanDrafts)
            .where(
              and(
                eq(challanDrafts.id, draft.id),
                eq(challanDrafts.companyId, company),
              ),
            );
        }
        await recordHistory(tx, historyActor(auth), history);
        return { id: recordId };
      },
    ),
  );
}

async function lockRecord(
  tx: Transaction,
  kind: OperationKind,
  id: string,
  company: string,
) {
  const [row] = await tx
    .select()
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, id),
        eq(operationRecords.kind, kind),
        eq(operationRecords.companyId, company),
      ),
    )
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
  return row;
}

export function changeOperationDeletion(
  db: Database,
  auth: Actor,
  kind: OperationKind,
  id: string,
  edit: { revision: number; company: string } | null,
  restoreCompany?: string,
) {
  return businessTransaction(db, auth, async (tx) => {
    const company = edit?.company ?? restoreCompany;
    if (!company) throw new RegisterError("not_found", 404);
    await lockOperationCompany(tx, company);
    const row = await lockRecord(tx, kind, id, company);
    const previous = decode(kind, row);
    if (
      edit
        ? Boolean(row.deletedAt)
        : !row.deletedAt ||
          row.deletedAt <=
            new Date(Date.now() - RECYCLE_RETENTION_MS).toISOString()
    ) {
      throw new RegisterError("not_found", 404);
    }
    if (edit && previous.revision !== edit.revision) {
      throw new RegisterError("operation_revision_changed");
    }
    const now = new Date().toISOString();
    if (edit && kind === "job_work") {
      await assertJobWorkRecordDeletable(tx, id, company);
    }
    let record: OperationRecord;
    if (edit) {
      record = {
        ...previous,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    } else if ("challanType" in previous) {
      assertCustomChallanStandalone(previous);
      const resolved = await validateChallanReferences(tx, previous, {
        allowDeletedParty: true,
        allowDeletedColors: true,
        allowMissingLocation: true,
        fallbackLocationLabel: previous.deliveryLocationLabel,
      });
      record = {
        ...previous,
        ...resolved,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    } else {
      const jobWorkerName = await validateJobWorker(tx, previous.jobWorkerId, {
        allowDeleted: true,
      });
      const location = await validateDeliveryLocation(
        tx,
        previous.jobWorkerId,
        previous.deliveryLocationId,
        {
          allowMissing: true,
          fallbackLabel: previous.deliveryLocationLabel,
        },
      );
      record = {
        ...previous,
        jobWorkerName,
        deliveryLocationLabel: location.address,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    }
    await tx
      .update(operationRecords)
      .set({
        deletedAt: edit ? now : null,
        updatedAt: now,
        data: JSON.stringify(record),
      })
      .where(eq(operationRecords.id, id));
    const action = edit ? "deleted" : "restored";
    const history: HistoryRecord[] = [
      "challanType" in record
        ? challanHistory(action, record)
        : jobWorkHistory(action, {
            id,
            companyId: company,
            title: jobWorkTitle(record),
          }),
    ];
    if (kind === "job_work") {
      await syncJobWorkLotsDeletion(tx, id, company, edit ? now : null, now);
    } else if (kind === "challan") {
      await syncDeliveryLinesDeletion(tx, id, company, edit ? now : null, now);
      if (edit) {
        history.push(...(await reopenLinesFinishedBy(tx, company, id, now)));
      }
    }
    await recordHistory(tx, historyActor(auth), history);
  });
}

export function operationBinItem(
  row: Pick<Row, "id" | "kind" | "data" | "deletedAt"> & {
    companyName: string | null;
  },
): RecycleItem | null {
  // The recycle bin reads job-work rows through its own jobWorkBinItem, so
  // only challan rows reach this helper.
  if (!row.deletedAt || row.kind !== "challan") {
    return null;
  }
  let record: OperationRecord;
  try {
    record = decode(row.kind, row);
  } catch {
    // A corrupt legacy row never blocks the recycle bin list.
    return null;
  }
  return {
    entity: row.kind,
    id: row.id,
    title: `${record.challanNo} · ${record.partyName}`,
    description: `${fmtDay(record.date)} · ${fmtKg(record.totalNetKg)} kg`,
    companyName: row.companyName,
    deletedAt: row.deletedAt,
    purgeAt: new Date(
      Date.parse(row.deletedAt) + RECYCLE_RETENTION_MS,
    ).toISOString(),
  };
}
