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
  ne,
  or,
  sql,
  type SQL,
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
  formatOperationNumber,
  packingTotals,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  challanRecordSchema,
  challanSeriesSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  operationRequestResultSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ChallanSave,
  ChallanSeriesSettingsSave,
  JobWorkReceiveRecord,
  JobWorkReceiveSave,
  JobWorkSendRecord,
  JobWorkSendSave,
  OperationRecords,
  PackingRecord,
  PackingSave,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ChallanRegisterCriteria,
  ChallanSeriesSetting,
  ChallanType,
  JobWorkReceiveRegisterCriteria,
  JobWorkSendRegisterCriteria,
  OperationCursor,
  OperationKind,
  OperationSummary,
  PackingRegisterCriteria,
} from "@kataria-syntex/shared/packing-challan-core";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  colors,
  companies,
  locations,
  operationRecords,
  operationSequences,
  operationSeriesSettings,
  packingBoxLinks,
  parties,
} from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import {
  appendVersion,
  historyCutoff,
  listVersions,
  retainedVersion,
} from "../lib/history";
import {
  containsWord,
  REGISTER_BATCH,
  registerAfter,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { executeStockOperation, OperationError } from "../lib/stock-operation";
import {
  assertPackingFitsReceive,
  assertSendEditSafe,
  assertSendLinksClear,
  closeSends,
  hydrateJobWorkReceives,
  hydrateJobWorkSends,
  receiveLinkedSendTotals,
  validateJobWorker,
  validateOrderReference,
  validateSendLinks,
} from "./job-work";
import {
  applyOperationStock,
  lockedBatchIds,
  lockedPackingBoxes,
  packingAvailability,
  packingBoxStatuses,
} from "./operation-stock";
import type { PackingRecordWithStatus } from "./operation-stock";
import {
  assertCustomChallanStandalone,
  assertSeriesCodeAvailable,
  buildChallanRecord,
  buildJobWorkReceiveRecord,
  buildJobWorkSendRecord,
  buildPackingRecord,
  normalizePackingRecord,
  RegisterError,
  restoreOperationSnapshot,
} from "./operation-register-rules";
import type { OperationRecord } from "./operation-register-rules";
import { packingGoodNetKgSql, readPackingGoodSummary } from "./packing-totals";
import type { PackingGoodSummary } from "./packing-totals";

type Row = typeof operationRecords.$inferSelect;

const recordSchemas = {
  packing: packingRecordSchema,
  challan: challanRecordSchema,
  job_work_send: jobWorkSendRecordSchema,
  job_work_receive: jobWorkReceiveRecordSchema,
} as const;

function decode<K extends OperationKind>(
  kind: K,
  row: Pick<Row, "data">,
): OperationRecords[K];
function decode(kind: OperationKind, row: Pick<Row, "data">): OperationRecord {
  const schema = recordSchemas[kind];
  try {
    const parsed = schema.parse(JSON.parse(row.data)) as OperationRecord;
    return kind === "packing"
      ? normalizePackingRecord(parsed as PackingRecord)
      : parsed;
  } catch {
    // Stored record JSON is written only from validated records, so a row
    // that no longer parses is corruption, not a client error.
    throw new OperationError("operation_corrupt", 500);
  }
}

export const decodeOperationRecord = decode;

/** A stored receive read for a Packing link; corrupt JSON reads as absent. */
function parseStoredReceive(data: string): JobWorkReceiveRecord | null {
  try {
    const parsed = jobWorkReceiveRecordSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function operationSearchWord(kind: OperationKind, word: string) {
  if (kind === "packing") {
    return containsWord(
      word,
      operationRecords.date,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.lotNo'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.colorLabel'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.denier'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.customerName'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.remarks'))`,
      sql`cast(json_extract(${operationRecords.data}, '$.boxes[*].boxNo') as char)`,
    );
  }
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
  if (kind === "job_work_send") {
    return containsWord(
      word,
      operationRecords.date,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.sendNo'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerName'))`,
      sql`json_unquote(json_extract(${operationRecords.data}, '$.orderNo'))`,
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
    sql`json_unquote(json_extract(${operationRecords.data}, '$.receiveNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.financialYear'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerName'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.workerChallanNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.orderNo'))`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.remarks'))`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].lotNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].boxNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].denier') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].colorLabel') as char)`,
  );
}

/**
 * The one shared pending read for a pending-only register: the ids that still
 * count as pending (not closed by hand and not finished by the shared
 * receive-credit math), the summary's pending kilograms, and every matching
 * send hydrated once, so the page, its summary and its cursor all read the
 * same set.
 */
type PendingSendPass = {
  pendingIds: string[];
  pendingKg: number;
  hydratedById: Map<string, JobWorkSendRecord>;
};

/**
 * One hydration pass over every matching send, shared by the pending id
 * filter, the summary's pending kilograms and the page rows, so overlapping
 * sets are never hydrated separately and all three read the same credits.
 * The pending math itself is unchanged: same predicate, same credit split,
 * same per-send addend and rounding as the standalone readers.
 */
async function pendingJobWorkSendPass(
  db: Database,
  criteria: JobWorkSendRegisterCriteria,
): Promise<PendingSendPass> {
  const words = registerWords(criteria.q);
  const rows = await db
    .select({ id: operationRecords.id, data: operationRecords.data })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "job_work_send"),
        eq(operationRecords.companyId, criteria.company),
        isNull(operationRecords.deletedAt),
        criteria.first ? gte(operationRecords.date, criteria.first) : undefined,
        criteria.last ? lte(operationRecords.date, criteria.last) : undefined,
        criteria.jobWorker
          ? eq(
              sql`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerId'))`,
              criteria.jobWorker,
            )
          : undefined,
        ...words.map((word) => operationSearchWord("job_work_send", word)),
      ),
    );
  const sends = rows.flatMap((row) => {
    try {
      const parsed = jobWorkSendRecordSchema.safeParse(JSON.parse(row.data));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
  const hydrated = await hydrateJobWorkSends(db, sends);
  return {
    pendingIds: hydrated
      .filter(
        (send) => !send.closedManually && send.pendingStatus !== "completed",
      )
      .map((send) => send.id),
    // The same addend pendingSendKg sums, over the same whole set: a send
    // closed by hand or finished by receives reads completed and adds nothing.
    pendingKg: roundKg3(
      hydrated.reduce(
        (total, send) =>
          send.pendingStatus === "completed"
            ? total
            : total +
              Math.max(
                0,
                send.totalNetKg -
                  (send.receivedGoodKg ?? 0) -
                  (send.receivedRejectKg ?? 0),
              ),
        0,
      ),
    ),
    hydratedById: new Map(hydrated.map((send) => [send.id, send])),
  };
}

export async function listOperationRecords<K extends OperationKind>(
  db: Database,
  kind: K,
  criteria:
    | PackingRegisterCriteria
    | ChallanRegisterCriteria
    | JobWorkSendRegisterCriteria
    | JobWorkReceiveRegisterCriteria,
  scope: string,
  cursor?: OperationCursor,
) {
  const base = and(
    eq(operationRecords.kind, kind),
    eq(operationRecords.companyId, criteria.company),
    isNull(operationRecords.deletedAt),
  );
  const packingCriteria =
    kind === "packing" ? (criteria as PackingRegisterCriteria) : null;
  const challanCriteria =
    kind === "challan" ? (criteria as ChallanRegisterCriteria) : null;
  const jobWorkerCriteria =
    kind === "job_work_send"
      ? (criteria as JobWorkSendRegisterCriteria)
      : kind === "job_work_receive"
        ? (criteria as JobWorkReceiveRegisterCriteria)
        : null;
  const pendingPass =
    kind === "job_work_send" &&
    (criteria as JobWorkSendRegisterCriteria).pendingOnly
      ? await pendingJobWorkSendPass(
          db,
          criteria as JobWorkSendRegisterCriteria,
        )
      : undefined;
  const pendingIds = pendingPass?.pendingIds;
  const matching = and(
    base,
    criteria.first ? gte(operationRecords.date, criteria.first) : undefined,
    criteria.last ? lte(operationRecords.date, criteria.last) : undefined,
    packingCriteria?.rejectOnly
      ? sql`cast(coalesce(json_extract(${operationRecords.data}, '$.rejectBoxes'), 0) as signed) > 0`
      : undefined,
    challanCriteria?.challanType
      ? sql`json_unquote(json_extract(${operationRecords.data}, '$.challanType')) = ${challanCriteria.challanType}`
      : undefined,
    jobWorkerCriteria?.jobWorker
      ? sql`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerId')) = ${jobWorkerCriteria.jobWorker}`
      : undefined,
    pendingIds !== undefined
      ? inArray(operationRecords.id, pendingIds)
      : undefined,
    ...registerWords(criteria.q).map((word) => operationSearchWord(kind, word)),
  );
  const storedNetKgExpr = sql<number>`cast(coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), 0) as double)`;
  const netKgExpr =
    kind === "packing" ? packingGoodNetKgSql() : storedNetKgExpr;
  const sortField =
    criteria.sort === "netKg"
      ? netKgExpr
      : criteria.sort === "lotNo"
        ? sql<
            string | null
          >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.lotNo'))), '')`
        : criteria.sort === "challanNo"
          ? sql<
              string | null
            >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))), '')`
          : criteria.sort === "partyName"
            ? sql<
                string | null
              >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.partyName'))), '')`
            : criteria.sort === "sendNo"
              ? sql<
                  string | null
                >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.sendNo'))), '')`
              : criteria.sort === "receiveNo"
                ? sql<
                    string | null
                  >`nullif(lower(json_unquote(json_extract(${operationRecords.data}, '$.receiveNo'))), '')`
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

  // The total counts the whole company register; every other figure counts
  // only matching rows, so the matching predicate belongs in WHERE. The
  // split keeps the original aggregates, with the CASE gate dropped.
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
    kind === "packing"
      ? readPackingGoodSummary(db, matching)
      : kind === "challan"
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
        : kind === "job_work_send"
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
                totalRows:
                  sql<number>`coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalRows'), 0) as signed)), 0)`.mapWith(
                    Number,
                  ),
                totalNetKg:
                  sql<number>`round(coalesce(sum(${netKgExpr}), 0), 3)`.mapWith(
                    Number,
                  ),
                totalGoodKg:
                  sql<number>`round(coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalGoodKg'), 0) as double)), 0), 3)`.mapWith(
                    Number,
                  ),
                totalRejectKg:
                  sql<number>`round(coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalRejectKg'), 0) as double)), 0), 3)`.mapWith(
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
    totalNetKg?: number;
    totalGoodKg?: number;
    totalRejectKg?: number;
  };
  const total = totals[0]?.total ?? 0;
  let summary: OperationSummary[K];
  if (kind === "packing") {
    const good = matched as unknown as PackingGoodSummary;
    summary = {
      total,
      count: good.count,
      totalBoxes: good.totalBoxes,
      totalGrossKg: good.totalGrossKg,
      totalLessKg: good.totalLessKg,
      totalCones: good.totalCones,
      rejectBoxes: good.rejectBoxes,
      rejectNetKg: good.rejectNetKg,
      totalNetKg: good.totalNetKg,
    } as unknown as OperationSummary[K];
  } else if (totals[0] && (matched as MatchedAggregate[])[0]) {
    const row = (matched as MatchedAggregate[])[0];
    summary = (
      kind === "job_work_send"
        ? {
            total,
            ...row,
            pendingKg: pendingPass
              ? pendingPass.pendingKg
              : await pendingSendKg(db, matching),
          }
        : { total, ...row }
    ) as OperationSummary[K];
  } else {
    summary = (
      kind === "challan"
        ? { total: 0, count: 0, totalRows: 0, totalNetKg: 0 }
        : kind === "job_work_send"
          ? {
              total: 0,
              count: 0,
              totalRows: 0,
              totalNetKg: 0,
              pendingKg: 0,
            }
          : {
              total: 0,
              count: 0,
              totalRows: 0,
              totalNetKg: 0,
              totalGoodKg: 0,
              totalRejectKg: 0,
            }
    ) as OperationSummary[K];
  }

  let records: OperationRecord[] = page.map((item) => decode(kind, item.row));
  if (records.length && kind === "packing") {
    records = await withPackingStatus(db, records as PackingRecord[]);
  } else if (records.length && kind === "job_work_send") {
    // Page rows are a subset of the pass set, so the shared hydration already
    // covers them; only a plain register read hydrates the page on its own.
    records = pendingPass
      ? (records as JobWorkSendRecord[]).map(
          (send) => pendingPass.hydratedById.get(send.id) ?? send,
        )
      : await hydrateJobWorkSends(db, records as JobWorkSendRecord[]);
  } else if (records.length && kind === "job_work_receive") {
    records = await hydrateJobWorkReceives(
      db,
      records as JobWorkReceiveRecord[],
    );
  }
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

/** Pending good kilograms across every matching send, from live receives. */
async function pendingSendKg(
  db: Database,
  matching: SQL | undefined,
): Promise<number> {
  const rows = await db
    .select({ data: operationRecords.data })
    .from(operationRecords)
    .where(and(matching, eq(operationRecords.kind, "job_work_send")));
  const sends = rows.flatMap((row) => {
    try {
      const parsed = jobWorkSendRecordSchema.safeParse(JSON.parse(row.data));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
  const hydrated = await hydrateJobWorkSends(db, sends);
  return roundKg3(
    hydrated.reduce(
      (total, send) =>
        send.pendingStatus === "completed"
          ? total
          : total +
            Math.max(
              0,
              send.totalNetKg -
                (send.receivedGoodKg ?? 0) -
                (send.receivedRejectKg ?? 0),
            ),
      0,
    ),
  );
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

/**
 * Attaches each carton's pool status and the available totals to packing
 * records. Register rows and the detail page share it, so a box badge names
 * and links the same document in both.
 */
async function withPackingStatus(
  db: Db,
  records: PackingRecord[],
): Promise<OperationRecord[]> {
  const statuses = await packingBoxStatuses(db, records);
  return records.map((packing) => {
    const boxes = statuses.get(packing.id);
    const withStatus: PackingRecordWithStatus = {
      ...packing,
      boxStatuses: packing.boxes.map(
        (box) =>
          boxes?.get(box.batchId) ?? {
            status: box.isReject ? "reject" : "available",
            refId: null,
            refNo: null,
            refKind: null,
          },
      ),
    };
    return { ...withStatus, ...packingAvailability(withStatus) };
  });
}

export async function getOperationRecordDetail<K extends OperationKind>(
  db: Database,
  kind: K,
  company: string,
  id: string,
) {
  let record: OperationRecord = await getOperationRecord(db, kind, company, id);
  let lockedBoxIds: string[] | undefined;
  let cumulative:
    | {
        linkedSendSentKg: number;
        linkedSendCumulativeReceivedKg: number;
      }
    | undefined;
  if (kind === "packing") {
    const packing = record as PackingRecord;
    lockedBoxIds = await lockedPackingBoxes(db, packing);
    // The detail page shows the same box badges as the register, so a deep
    // link to one record hydrates the pool status itself.
    record = (await withPackingStatus(db, [packing]))[0] ?? packing;
  } else if (kind === "job_work_receive") {
    const receive = record as JobWorkReceiveRecord;
    lockedBoxIds = await lockedBatchIds(
      db,
      receive.rows.flatMap((row) => (row.batchId ? [row.batchId] : [])),
    );
    record = (await hydrateJobWorkReceives(db, [receive]))[0] ?? receive;
    cumulative = await receiveLinkedSendTotals(
      db,
      company,
      receive.sendLinks.map((link) => link.sendId),
    );
  } else if (kind === "job_work_send") {
    record =
      (await hydrateJobWorkSends(db, [record as JobWorkSendRecord]))[0] ??
      record;
  }
  return {
    record: record as OperationRecords[K],
    ...(lockedBoxIds !== undefined ? { lockedBoxIds } : {}),
    ...(cumulative ?? {}),
  };
}

export async function operationHistory(
  db: Db,
  kind: OperationKind,
  company: string,
  id: string,
) {
  await getOperationRecord(db, kind, company, id);
  return (await listVersions(db, kind, id)).map((row) => {
    let before: unknown;
    let data: unknown;
    try {
      before =
        row.beforeData === null
          ? undefined
          : row.beforeData === "null"
            ? null
            : JSON.parse(row.beforeData);
      data = JSON.parse(row.data);
    } catch {
      // History rows are written from validated records; unreadable JSON
      // means corruption, not a client error.
      throw new OperationError("operation_corrupt", 500);
    }
    return {
      version: row.version,
      kind: row.kind,
      at: row.at,
      byName: row.byName ?? "System",
      before,
      data,
    };
  });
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
    const sendNo = typeof value.sendNo === "string" ? value.sendNo : "";
    const receiveNo =
      typeof value.receiveNo === "string" ? value.receiveNo : "";
    const series =
      typeof value.seriesCode === "string" && value.seriesCode
        ? value.seriesCode
        : sendNo
          ? JOB_WORK_SERIES.send
          : receiveNo
            ? JOB_WORK_SERIES.receive
            : "";
    const documentNo = challanNo || sendNo || receiveNo;
    if (!series || !documentNo) return null;
    const number =
      parseSeriesNumber(documentNo, formatFor(series)) ??
      parseSeriesNumber(documentNo, { prefix: series, suffix: "" });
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
          ? eq(operationRecords.kind, "job_work_send")
          : series === JOB_WORK_SERIES.receive
            ? eq(operationRecords.kind, "job_work_receive")
            : eq(operationRecords.kind, "challan"),
        eq(operationRecords.companyId, company),
        resetOnFinancialYear ? yearCondition : undefined,
        series === JOB_WORK_SERIES.send || series === JOB_WORK_SERIES.receive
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

/**
 * BOX numbers draw on one counter per firm, but legacy cartons may exist
 * without a counter row. Like nextSequenceForSeries, a missing row seeds from
 * the highest BOX-<n> already linked in that firm instead of restarting at 1,
 * so a live box number is never reissued.
 */
async function nextBoxSequence(
  tx: Transaction,
  company: string,
  lock = false,
): Promise<number> {
  const counter = tx
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(
      and(
        eq(operationSequences.scope, company),
        eq(operationSequences.series, "BOX"),
        eq(operationSequences.financialYear, ""),
      ),
    )
    .limit(1);
  const [row] = await (lock ? counter.for("update") : counter);
  if (row) return row.next;
  const issued = tx
    .select({ boxNo: packingBoxLinks.boxNo })
    .from(packingBoxLinks)
    .innerJoin(
      operationRecords,
      eq(operationRecords.id, packingBoxLinks.packingId),
    )
    .where(eq(operationRecords.companyId, company));
  const existing = await (lock ? issued.for("update") : issued);
  let maxSeq = 0;
  for (const item of existing) {
    const match = /^BOX-(\d+)$/.exec(item.boxNo);
    const number = match ? Number(match[1]) : 0;
    if (Number.isSafeInteger(number) && number > maxSeq) maxSeq = number;
  }
  return maxSeq + 1;
}

export async function nextOperationNumber(
  db: Db,
  company: string,
  series: string,
  date = todayIstIso(),
) {
  assertSeriesCodeAvailable(series);
  const config = await seriesConfig(db, company, series);
  const next = await nextSequenceForSeries(
    db,
    company,
    series,
    config.reset,
    date,
    config,
  );
  return formatOperationNumber(config.prefix, next, config.suffix);
}

/** Preview the next Job Work Challan number for a date. */
export async function previewNextJobWorkSendNumber(
  db: Db,
  company: string,
  date = todayIstIso(),
) {
  const series = JOB_WORK_SERIES.send;
  const config = await seriesConfig(db, company, series);
  const next = await nextSequenceForSeries(
    db,
    company,
    series,
    config.reset,
    date,
    config,
  );
  return formatOperationNumber(config.prefix, next, config.suffix);
}

export async function listChallanSeriesSettings(
  db: Db,
  company: string,
  date = todayIstIso(),
): Promise<ChallanSeriesSetting[]> {
  const settingRows = (
    await db
      .select()
      .from(operationSeriesSettings)
      .where(
        and(
          eq(operationSeriesSettings.companyId, company),
          ne(operationSeriesSettings.series, "RT1"),
        ),
      )
  ).filter((row) => row.series !== "RT1");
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
    [JOB_WORK_SERIES.receive, "custom"],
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
    [
      JOB_WORK_SERIES.receive,
      {
        challanType: "custom",
        label: JOB_WORK_SERIES_LABELS.receive,
        isCustom: false,
      },
    ],
  ]);

  for (const row of issuedSeriesRows) {
    if (
      row.seriesCode &&
      row.seriesCode !== "RT1" &&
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
      row.series !== "RT1" &&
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
      row.series !== "BOX" &&
      row.series !== "RT1" &&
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
      if (!parsed || !scannedSeries.includes(parsed.series)) continue;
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
    (series) =>
      series !== JOB_WORK_SERIES.send && series !== JOB_WORK_SERIES.receive,
  );
  const scannedJobWork = scannedSeries.filter(
    (series) =>
      series === JOB_WORK_SERIES.send || series === JOB_WORK_SERIES.receive,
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
          inArray(
            operationRecords.kind,
            scannedJobWork.map((series) =>
              series === JOB_WORK_SERIES.send
                ? "job_work_send"
                : "job_work_receive",
            ),
          ),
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

export function saveChallanSeriesSettings(
  db: Database,
  auth: AuthContext,
  input: ChallanSeriesSettingsSave,
): Promise<ChallanSeriesSetting[]> {
  return businessTransaction(db, auth, async (tx) => {
    if (input.settings.some((item) => item.series === "RT1")) {
      throw new RegisterError("invalid_request", 400);
    }
    await lockOperationCompany(tx, input.companyId);
    const now = new Date().toISOString();
    if (input.settings.length) {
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
      await appendVersion(tx, {
        entity: "challan_series_settings",
        recordId: input.companyId,
        kind: "edit",
        before: null,
        data: input.settings,
        userId: auth.userId,
      });
    }
    return listChallanSeriesSettings(tx, input.companyId);
  });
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

async function validatePackingReferences(
  tx: Transaction,
  fields: Pick<PackingSave["fields"], "colorId" | "customerId">,
  options: ReferenceOptions = {},
) {
  if (fields.colorId) {
    await validateReferenceColors(tx, [fields.colorId], options);
  }
  let customerName = "";
  if (fields.customerId) {
    const [customer] = await tx
      .select({ name: parties.name })
      .from(parties)
      .where(
        options.allowDeletedParty
          ? eq(parties.id, fields.customerId)
          : and(eq(parties.id, fields.customerId), isNull(parties.deletedAt)),
      )
      .limit(1)
      .for("update");
    if (!customer) throw new RegisterError("invalid_request", 400);
    customerName = customer.name;
  }
  return { customerName };
}

/**
 * Reference locks follow one order on every save and restore path, matching
 * packing validation: colors first (sorted by id inside the helper), then
 * every party sorted by id, then locations.
 */
async function validateChallanReferences(
  tx: Transaction,
  fields: Pick<
    ChallanSave["fields"],
    "partyId" | "deliveryLocationId" | "rows"
  >,
  options: ReferenceOptions = {},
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

  let deliveryLocationLabel = "";
  if (fields.deliveryLocationId) {
    const [location] = await tx
      .select({ id: locations.id, address: locations.address })
      .from(locations)
      .where(
        and(
          eq(locations.id, fields.deliveryLocationId),
          eq(locations.partyId, fields.partyId),
        ),
      )
      .limit(1)
      .for("update");
    if (!location) throw new RegisterError("invalid_request", 400);
    deliveryLocationLabel = location.address;
  }

  return {
    partyName: party.name,
    deliveryLocationLabel,
  };
}

type Save =
  | { kind: "packing"; input: PackingSave }
  | { kind: "challan"; input: ChallanSave }
  | { kind: "job_work_send"; input: JobWorkSendSave }
  | { kind: "job_work_receive"; input: JobWorkReceiveSave };

async function lockOperationCompany(tx: Transaction, company: string) {
  const [knownCompany] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, company), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!knownCompany) throw new RegisterError("not_found", 404);
}

/**
 * Restoring job work can collide with a box or send taken meanwhile. That is a
 * job-work conflict, not a generic stock shortage.
 */
async function applyRestoredOperationStock(
  tx: Transaction,
  kind: OperationKind,
  before: OperationRecord | null,
  after: OperationRecord | null,
  now: string,
) {
  try {
    await applyOperationStock(tx, before, after, now);
  } catch (error) {
    if (
      (kind === "job_work_send" || kind === "job_work_receive") &&
      error instanceof RegisterError &&
      error.code === "operation_stock_unavailable"
    ) {
      throw new RegisterError("operation_job_work_unavailable");
    }
    throw error;
  }
}

export function saveOperationRecord(
  db: Database,
  auth: AuthContext,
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
        const current = id ? await lockRecord(tx, kind, id, company) : null;
        const previous = current ? decode(kind, current) : null;
        if (current?.deletedAt) throw new RegisterError("not_found", 404);
        if (previous && previous.revision !== input.revision) {
          throw new RegisterError("operation_revision_changed");
        }
        const recordId = id ?? crypto.randomUUID();
        const now = new Date().toISOString();
        let record: OperationRecord;
        if (save.kind === "packing") {
          const old = previous && "boxes" in previous ? previous : null;
          const fields = save.input.fields;
          const { customerName } = await validatePackingReferences(tx, fields, {
            allowDeletedParty: old?.customerId === fields.customerId,
            allowedDeletedColorIds:
              old && fields.colorId && old.colorId === fields.colorId
                ? new Set([fields.colorId])
                : new Set(),
          });
          const orderNo = save.input.fields.orderId
            ? await validateOrderReference(
                tx,
                company,
                save.input.fields.orderId,
              )
            : "";
          let sourceReceiveNo = "";
          let sourceReceive: JobWorkReceiveRecord | null = null;
          if (save.input.fields.sourceReceiveId) {
            const [receiveRow] = await tx
              .select({ data: operationRecords.data })
              .from(operationRecords)
              .where(
                and(
                  eq(operationRecords.id, save.input.fields.sourceReceiveId),
                  eq(operationRecords.kind, "job_work_receive"),
                  eq(operationRecords.companyId, company),
                  isNull(operationRecords.deletedAt),
                ),
              )
              .limit(1)
              .for("update");
            // A corrupt stored receive reads as a bad reference, never as a
            // raw JSON crash.
            const receive = receiveRow
              ? parseStoredReceive(receiveRow.data)
              : null;
            if (!receive) {
              throw new RegisterError("invalid_request", 400);
            }
            if (receive.alreadyPacked) {
              // Already-packed cartons go straight to a Sales Challan, never
              // back through Packing, or their boxes would count twice.
              throw new RegisterError("invalid_request", 400);
            }
            sourceReceive = receive;
            sourceReceiveNo = receive.receiveNo;
          }
          const packed = await buildPackingRecord(
            {
              ...save.input,
              fields: {
                ...save.input.fields,
                customerName,
                orderNo,
                sourceReceiveNo,
              },
            },
            old,
            recordId,
            now,
            async (boxCount) =>
              allocate(
                tx,
                company,
                "BOX",
                boxCount,
                "",
                await nextBoxSequence(tx, company, true),
              ),
          );
          record = packed;
          if (sourceReceive) {
            await assertPackingFitsReceive(
              tx,
              company,
              sourceReceive,
              packed,
              id,
            );
          }
        } else if (save.kind === "challan") {
          const old = previous && "challanNo" in previous ? previous : null;
          const fields = save.input.fields;
          assertCustomChallanStandalone(fields);
          assertSeriesCodeAvailable(fields.seriesCode, old?.seriesCode);
          const resolved = await validateChallanReferences(tx, fields, {
            allowDeletedParty: old?.partyId === fields.partyId,
            allowedDeletedColorIds: old
              ? new Set(
                  old.rows.flatMap((row) => (row.colorId ? [row.colorId] : [])),
                )
              : new Set(),
          });
          const orderNo =
            fields.challanType === "custom"
              ? ""
              : fields.orderId
                ? await validateOrderReference(tx, company, fields.orderId)
                : "";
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
                orderNo,
              },
            },
            old,
            recordId,
            now,
            number,
          );
        } else if (save.kind === "job_work_send") {
          const fields = save.input.fields;
          const old = previous && "sendNo" in previous ? previous : null;
          const jobWorkerName = await validateJobWorker(
            tx,
            fields.jobWorkerId,
            { allowDeleted: old?.jobWorkerId === fields.jobWorkerId },
          );
          const orderNo = fields.orderId
            ? await validateOrderReference(tx, company, fields.orderId)
            : "";
          let number = old?.sendNo;
          if (!number) {
            const series = JOB_WORK_SERIES.send;
            const config = await seriesConfig(tx, company, series, true);
            const reset = config.reset;
            const year = financialYearKey(fields.date);
            const fyBucket = reset ? year : "";
            const initialNext = await nextSequenceForSeries(
              tx,
              company,
              series,
              reset,
              fields.date,
              config,
              true,
            );
            const assigned = await allocate(
              tx,
              company,
              series,
              1,
              fyBucket,
              initialNext,
            );
            await rememberChallanNumber(
              tx,
              company,
              series,
              reset ? "" : year,
              assigned,
            );
            number = formatOperationNumber(
              config.prefix,
              assigned,
              config.suffix,
            );
          }
          record = buildJobWorkSendRecord(
            {
              ...save.input,
              fields: { ...fields, jobWorkerName, orderNo },
            },
            old,
            recordId,
            now,
            number,
          );
          if (old) {
            await assertSendEditSafe(
              tx,
              company,
              old,
              record as JobWorkSendRecord,
            );
          }
        } else {
          const fields = save.input.fields;
          const old = previous && "receiveNo" in previous ? previous : null;
          // Lock the linked send rows before party rows so a send save that
          // holds its own record and waits for the party cannot deadlock us.
          const linkedSends = await validateSendLinks(
            tx,
            company,
            fields.jobWorkerId,
            fields.sendLinks,
            old?.sendLinks ?? [],
          );
          const jobWorkerName = await validateJobWorker(
            tx,
            fields.jobWorkerId,
            { allowDeleted: old?.jobWorkerId === fields.jobWorkerId },
          );
          const orderNo = fields.orderId
            ? await validateOrderReference(tx, company, fields.orderId)
            : "";
          let number = old?.receiveNo;
          if (!number) {
            const series = JOB_WORK_SERIES.receive;
            const config = await seriesConfig(tx, company, series, true);
            const reset = config.reset;
            const year = financialYearKey(fields.date);
            const fyBucket = reset ? year : "";
            const initialNext = await nextSequenceForSeries(
              tx,
              company,
              series,
              reset,
              fields.date,
              config,
              true,
            );
            const assigned = await allocate(
              tx,
              company,
              series,
              1,
              fyBucket,
              initialNext,
            );
            await rememberChallanNumber(
              tx,
              company,
              series,
              reset ? "" : year,
              assigned,
            );
            number = formatOperationNumber(
              config.prefix,
              assigned,
              config.suffix,
            );
          }
          record = await buildJobWorkReceiveRecord(
            {
              ...save.input,
              fields: {
                ...fields,
                jobWorkerName,
                orderNo,
                sendLinks: linkedSends.map((send) => ({
                  sendId: send.id,
                  sendNo: send.sendNo,
                })),
              },
            },
            old,
            recordId,
            now,
            number,
            async (boxCount) =>
              allocate(
                tx,
                company,
                "BOX",
                boxCount,
                "",
                await nextBoxSequence(tx, company, true),
              ),
          );
          if (fields.closeLinkedSends) {
            await closeSends(tx, auth.userId, linkedSends, now);
          }
        }
        await applyOperationStock(tx, previous, record, now);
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
        await appendVersion(tx, {
          entity: kind,
          recordId,
          kind: previous ? "edit" : "create",
          before: previous,
          data: record,
          userId: auth.userId,
        });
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
  auth: AuthContext,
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
        : !row.deletedAt || row.deletedAt <= historyCutoff()
    ) {
      throw new RegisterError("not_found", 404);
    }
    if (edit && previous.revision !== edit.revision) {
      throw new RegisterError("operation_revision_changed");
    }
    const now = new Date().toISOString();
    if (edit && kind === "job_work_send") {
      await assertSendLinksClear(tx, company, id);
    }
    let record: OperationRecord;
    if (edit) {
      record = {
        ...previous,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    } else if ("boxes" in previous) {
      // Restoring from the bin revalidates master references like a version
      // restore: existing masters binned meanwhile stay allowed.
      const { customerName } = await validatePackingReferences(tx, previous, {
        allowDeletedParty: true,
        allowDeletedColors: true,
      });
      record = {
        ...previous,
        customerName,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    } else if ("challanNo" in previous) {
      assertCustomChallanStandalone(previous);
      const resolved = await validateChallanReferences(tx, previous, {
        allowDeletedParty: true,
        allowDeletedColors: true,
      });
      record = {
        ...previous,
        ...resolved,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    } else if ("sendNo" in previous) {
      const jobWorkerName = await validateJobWorker(tx, previous.jobWorkerId, {
        allowDeleted: true,
      });
      const orderNo = previous.orderId
        ? await validateOrderReference(tx, company, previous.orderId)
        : "";
      record = {
        ...previous,
        jobWorkerName,
        orderNo,
        revision: previous.revision + 1,
        updatedAt: now,
      };
    } else {
      // Restoring keeps the links the binned receive already had.
      const sends = await validateSendLinks(
        tx,
        company,
        previous.jobWorkerId,
        previous.sendLinks,
        previous.sendLinks,
      );
      const jobWorkerName = await validateJobWorker(tx, previous.jobWorkerId, {
        allowDeleted: true,
      });
      const orderNo = previous.orderId
        ? await validateOrderReference(tx, company, previous.orderId)
        : "";
      record = {
        ...previous,
        jobWorkerName,
        orderNo,
        sendLinks: sends.map((send) => ({
          sendId: send.id,
          sendNo: send.sendNo,
        })),
        revision: previous.revision + 1,
        updatedAt: now,
      };
    }
    await applyRestoredOperationStock(
      tx,
      kind,
      edit ? previous : null,
      edit ? null : record,
      now,
    );
    await tx
      .update(operationRecords)
      .set({
        deletedAt: edit ? now : null,
        updatedAt: now,
        data: JSON.stringify(record),
      })
      .where(eq(operationRecords.id, id));
    await appendVersion(tx, {
      entity: kind,
      recordId: id,
      kind: edit ? "delete" : "restore",
      before: edit ? previous : null,
      data: record,
      userId: auth.userId,
    });
  });
}

export function restoreOperationVersion(
  db: Database,
  auth: AuthContext,
  kind: OperationKind,
  company: string,
  id: string,
  version: number,
) {
  return businessTransaction(db, auth, async (tx) => {
    await lockOperationCompany(tx, company);
    const row = await lockRecord(tx, kind, id, company);
    if (row.deletedAt) throw new RegisterError("not_found", 404);
    const previous = decode(kind, row);
    const savedVersion = await retainedVersion(tx, kind, id, version);
    if (!savedVersion) throw new RegisterError("not_found", 404);
    const now = new Date().toISOString();
    let restored = restoreOperationSnapshot(
      kind,
      previous,
      savedVersion.data,
      version,
      now,
    );
    if ("boxes" in restored) {
      const { customerName } = await validatePackingReferences(tx, restored, {
        allowDeletedParty: true,
        allowDeletedColors: true,
      });
      restored = {
        ...restored,
        customerName,
      };
    } else if ("challanNo" in restored) {
      const resolved = await validateChallanReferences(tx, restored, {
        allowDeletedParty: true,
        allowDeletedColors: true,
      });
      restored = {
        ...restored,
        ...resolved,
      };
    } else if ("sendNo" in restored) {
      const jobWorkerName = await validateJobWorker(tx, restored.jobWorkerId, {
        allowDeleted: true,
      });
      const orderNo = restored.orderId
        ? await validateOrderReference(tx, company, restored.orderId)
        : "";
      restored = { ...restored, jobWorkerName, orderNo };
      await assertSendEditSafe(
        tx,
        company,
        previous as JobWorkSendRecord,
        restored,
      );
    } else {
      const sends = await validateSendLinks(
        tx,
        company,
        restored.jobWorkerId,
        restored.sendLinks,
        "receiveNo" in previous ? previous.sendLinks : [],
      );
      const jobWorkerName = await validateJobWorker(tx, restored.jobWorkerId, {
        allowDeleted: true,
      });
      const orderNo = restored.orderId
        ? await validateOrderReference(tx, company, restored.orderId)
        : "";
      restored = {
        ...restored,
        jobWorkerName,
        orderNo,
        sendLinks: sends.map((send) => ({
          sendId: send.id,
          sendNo: send.sendNo,
        })),
      };
    }
    await applyRestoredOperationStock(tx, kind, previous, restored, now);
    await tx
      .update(operationRecords)
      .set({
        date: restored.date,
        data: JSON.stringify(restored),
        updatedAt: now,
      })
      .where(eq(operationRecords.id, id));
    await appendVersion(tx, {
      entity: kind,
      recordId: id,
      kind: "restore",
      before: previous,
      data: restored,
      userId: auth.userId,
    });
    return { id };
  });
}

export function operationBinItem(
  row: Pick<Row, "id" | "kind" | "data" | "deletedAt"> & {
    companyName: string | null;
  },
): RecycleItem | null {
  // The recycle bin reads job-work rows through its own jobWorkBinItem, so
  // only Packing and challan rows reach this helper.
  if (!row.deletedAt || (row.kind !== "packing" && row.kind !== "challan")) {
    return null;
  }
  let record: OperationRecord;
  try {
    record = decode(row.kind, row);
  } catch {
    // A corrupt legacy row never blocks the recycle bin list.
    return null;
  }
  const netKg =
    "boxes" in record
      ? packingTotals(record.boxes, record.tubeGrams, record.boxGrams)
          .totalNetKg
      : record.totalNetKg;
  return {
    entity: row.kind,
    id: row.id,
    title:
      "boxes" in record
        ? record.lotNo || "Packing entry"
        : `${record.challanNo} · ${record.partyName}`,
    description: `${fmtDay(record.date)} · ${fmtKg(netKg)} kg`,
    companyName: row.companyName,
    deletedAt: row.deletedAt,
    purgeAt: new Date(
      Date.parse(row.deletedAt) + (Date.now() - Date.parse(historyCutoff())),
    ).toISOString(),
  };
}
