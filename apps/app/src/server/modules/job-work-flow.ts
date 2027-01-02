/**
 * Job Work: what is sent to a job worker, lot by lot, what comes back, and the
 * rejected cones sent again. Rules: order-flow.md.
 */
import { newRecordId } from "@kataria-syntex/shared/record-id";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  getColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { array, object, string } from "zod";
import { operationRequestResultSchema } from "@kataria-syntex/shared/challan";
import {
  DC_BOX_COUNTER,
  JW_BOX_COUNTER,
  LOT_COUNTER,
  computeLotState,
  computeLotTotals,
  computeReturnOutcome,
  jobWorkTotals,
  recalculateLotAfterReturnChange,
  recalculateLotAfterReturnDeleted,
  recalculateLotAfterSentChange,
} from "@kataria-syntex/shared/flow-core";
import {
  jobWorkRecordSchema,
  type JobWorkAllocation,
  type JobWorkBulkReturn,
  type JobWorkLotAssign,
  type JobWorkLotCursor,
  type JobWorkLotRecord,
  type JobWorkLotStateRecord,
  type JobWorkLotsPage,
  type JobWorkLotsQuery,
  type JobWorkRecord,
  type JobWorkRecordDetail,
  type JobWorkRejectItem,
  type JobWorkRejectRemove,
  type JobWorkReturnCreate,
  type JobWorkReturnRecord,
  type JobWorkReturnUpdate,
  type JobWorkSave,
  type JobWorkWorkerSummary,
  type NextNumbersPreview,
} from "@kataria-syntex/shared/job-work-flow";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import {
  challanDrafts,
  colors,
  deliveryLines,
  jobWorkLotOrders,
  jobWorkLots,
  jobWorkRedyes,
  jobWorkReturns,
  operationRecords,
  orders,
  parties,
} from "../db/schema";
import {
  readTogether,
  type Database,
  type Db,
  type Transaction,
} from "../lib/db";
import {
  containsWord,
  REGISTER_BATCH,
  registerWords,
} from "../lib/register-read";
import { executeStockOperation } from "../lib/stock-operation";
import { lockDraftForConversion } from "./challan-drafts";
import { claimChallanNumber, releaseChallanNumbers } from "./challan-numbers";
import { fillReservedNumbers, peekReservedCounters } from "./flow-counters";
import {
  historyActor,
  historyChanges,
  recordHistory,
  showCount,
  type HistoryRecord,
} from "./history";
import {
  lockCompany,
  validateColors,
  validateDeliveryLocation,
  validateJobWorker,
} from "./job-work";
import {
  jobWorkChanges,
  jobWorkHistory,
  jobWorkLotTitle,
  jobWorkTitle,
  lotStateChanges,
  returnChanges,
} from "./job-work-history";
import {
  assertLotSeen,
  conesByLot,
  lotKey,
  rejectItem,
  returnFields,
  sameAssignment,
  sameReturn,
  summarizeWorkers,
  usualCones,
} from "./job-work-rules";
import { RegisterError } from "./operation-register-rules";
import { groupBy, recalculateOrdersOfLots, redyedFrom } from "./order-progress";

type LotRow = typeof jobWorkLots.$inferSelect;
type ReturnRow = typeof jobWorkReturns.$inferSelect;

const liveLots = (companyId: string) =>
  and(eq(jobWorkLots.companyId, companyId), isNull(jobWorkLots.deletedAt));

/** Preview-only counter values for the Job Work and Delivery forms. */
export async function getNextNumbers(
  db: Database,
  companyId: string,
): Promise<NextNumbersPreview> {
  const next = await peekReservedCounters(db, companyId, [
    LOT_COUNTER,
    JW_BOX_COUNTER,
    DC_BOX_COUNTER,
  ]);
  return {
    lot: next[LOT_COUNTER],
    jobBox: next[JW_BOX_COUNTER],
    deliveryBox: next[DC_BOX_COUNTER],
  };
}

const packedLotsSchema = array(
  object({
    denier: string(),
    boxes: array(object({ cones: string() })),
  }),
);

/** Up to 8 most used cone counts of a box, from the last 100 records. */
export async function getPastCones(
  db: Database,
  companyId: string,
  filters: { denier?: string; worker?: string },
): Promise<{ cones: number[] }> {
  const rows = await db
    .select({
      lots: sql<string>`cast(json_extract(${operationRecords.data}, '$.lots') as char)`,
    })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.kind, "job_work"),
        eq(operationRecords.companyId, companyId),
        isNull(operationRecords.deletedAt),
        filters.worker
          ? eq(
              sql`json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerId'))`,
              filters.worker,
            )
          : undefined,
      ),
    )
    .orderBy(desc(operationRecords.date), desc(operationRecords.id))
    .limit(100);
  return {
    cones: usualCones(
      rows.flatMap((row) => packedLotsSchema.parse(JSON.parse(row.lots))),
      filters.denier,
    ),
  };
}

// ── Reading lots ────────────────────────────────────────────────────────────

/** Lots with the names and the challan they show. */
const selectLots = (db: Db) =>
  db
    .select({
      lot: jobWorkLots,
      challanNo: sql<
        string | null
      >`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`,
      makeChallan: sql<number>`coalesce(cast(json_extract(${operationRecords.data}, '$.makeChallan') as signed), 1)`,
      workerName: parties.name,
      colorName: colors.name,
    })
    .from(jobWorkLots)
    .leftJoin(operationRecords, eq(operationRecords.id, jobWorkLots.recordId))
    .leftJoin(parties, eq(parties.id, jobWorkLots.jobWorkerId))
    .leftJoin(colors, eq(colors.id, jobWorkLots.colorId))
    .$dynamic();
type SelectedLot = Awaited<ReturnType<typeof selectLots>>[number];

const presentReturn = (row: ReturnRow): JobWorkReturnRecord => {
  const { companyId: _company, ...fields } = row;
  return fields;
};

/** Each lot with its returns, orders and re-dyeing worked in. */
async function presentLots(
  db: Db,
  selected: readonly SelectedLot[],
  includeReturns: boolean,
): Promise<JobWorkLotStateRecord[]> {
  if (!selected.length) return [];
  const lotIds = selected.map(({ lot }) => lot.id);
  const [allocations, returns, redyed, redyeOf] = await readTogether(db, [
    db
      .select({
        lotId: jobWorkLotOrders.lotId,
        orderId: jobWorkLotOrders.orderId,
        cones: jobWorkLotOrders.cones,
        orderNo: orders.orderNo,
        partyName: parties.name,
      })
      .from(jobWorkLotOrders)
      .leftJoin(orders, eq(orders.id, jobWorkLotOrders.orderId))
      .leftJoin(parties, eq(parties.id, orders.partyId))
      .where(inArray(jobWorkLotOrders.lotId, lotIds))
      .orderBy(asc(jobWorkLotOrders.position)),
    db
      .select()
      .from(jobWorkReturns)
      .where(inArray(jobWorkReturns.lotId, lotIds))
      .orderBy(asc(jobWorkReturns.date), asc(jobWorkReturns.id)),
    redyedFrom(db, lotIds),
    db
      .select({
        lotId: jobWorkRedyes.sourceLotId,
        targetLotId: jobWorkRedyes.targetLotId,
        cones: jobWorkRedyes.cones,
        lotNo: jobWorkLots.lotNo,
      })
      .from(jobWorkRedyes)
      .leftJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.sourceLotId))
      .where(inArray(jobWorkRedyes.targetLotId, lotIds)),
  ]);
  const allocationsByLot = groupBy(allocations, (row) => row.lotId);
  const returnsByLot = groupBy(returns, (row) => row.lotId);
  const redyedByLot = conesByLot(redyed);
  const sourcesByLot = groupBy(redyeOf, (row) => row.targetLotId);

  return selected.map(({ lot, ...names }) => {
    const lotReturns = returnsByLot.get(lot.id) ?? [];
    const redyedFromCones = redyedByLot.get(lot.id) ?? 0;
    const { isClosed: _closed, ...computed } = computeLotState(
      lot,
      lotReturns,
      redyedFromCones,
    );
    const { companyId: _company, deletedAt: _bin, ...own } = lot;
    return {
      ...own,
      isRedye: lot.isRedye !== 0,
      // JSON's own null comes out of the database as the word.
      challanNo: names.challanNo === "null" ? null : names.challanNo,
      makeChallan: Number(names.makeChallan) !== 0,
      colorLabel: names.colorName ?? "",
      jobWorkerName: names.workerName ?? "",
      ...computed,
      redyedFromCones,
      allocations: (allocationsByLot.get(lot.id) ?? []).map((row) => ({
        orderId: row.orderId,
        orderNo: row.orderNo ?? "",
        partyName: row.partyName ?? "",
        cones: row.cones,
      })),
      redyeOf: (sourcesByLot.get(lot.id) ?? []).map((row) => ({
        lotId: row.lotId,
        lotNo: row.lotNo ?? "",
        cones: row.cones,
      })),
      ...(includeReturns ? { returns: lotReturns.map(presentReturn) } : {}),
    };
  });
}

export async function getJobWorkRecordDetail(
  db: Database,
  companyId: string,
  id: string,
): Promise<JobWorkRecordDetail> {
  const [[row], lots] = await Promise.all([
    db
      .select({ data: operationRecords.data })
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.id, id),
          eq(operationRecords.kind, "job_work"),
          eq(operationRecords.companyId, companyId),
          isNull(operationRecords.deletedAt),
        ),
      )
      .limit(1),
    selectLots(db)
      .where(and(eq(jobWorkLots.recordId, id), liveLots(companyId)))
      .orderBy(asc(jobWorkLots.position)),
  ]);
  if (!row) throw new RegisterError("not_found", 404);
  return {
    record: jobWorkRecordSchema.parse(JSON.parse(row.data)),
    lotStates: await presentLots(db, lots, true),
  };
}

/** How many lots the firm has, and how many of each state match the list. */
async function countLots(
  db: Database,
  query: Pick<JobWorkLotsQuery, "company" | "state">,
  matching: SQL | undefined,
): Promise<JobWorkLotsPage["summary"]> {
  const hasReturnExpr = exists(
    db
      .select({ id: jobWorkReturns.id })
      .from(jobWorkReturns)
      .where(eq(jobWorkReturns.lotId, jobWorkLots.id)),
  );

  const [totalRows, stateCounts] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)`.mapWith(Number),
        openTotal:
          sql<number>`coalesce(sum(case when ${jobWorkLots.closedAt} is null then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
      })
      .from(jobWorkLots)
      .where(liveLots(query.company)),
    db
      .select({
        count: sql<number>`count(*)`.mapWith(Number),
        returnedCount:
          sql<number>`coalesce(sum(case when ${jobWorkLots.closedAt} is not null then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        partialCount:
          sql<number>`coalesce(sum(case when ${jobWorkLots.closedAt} is null and ${hasReturnExpr} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        outCount:
          sql<number>`coalesce(sum(case when ${jobWorkLots.closedAt} is null and not ${hasReturnExpr} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
      })
      .from(jobWorkLots)
      .where(matching),
  ]);
  const counts = stateCounts[0];
  const matchedCount =
    query.state === "out"
      ? (counts?.outCount ?? 0) + (counts?.partialCount ?? 0)
      : query.state === "returned"
        ? (counts?.returnedCount ?? 0)
        : (counts?.count ?? 0);

  return {
    total: totalRows[0]?.total ?? 0,
    count: matchedCount,
    openTotal: totalRows[0]?.openTotal ?? 0,
    outCount: counts?.outCount ?? 0,
    partialCount: counts?.partialCount ?? 0,
    returnedCount: counts?.returnedCount ?? 0,
  };
}

/** Lists job work lots with filters and SQL cursor pagination. */
export async function listJobWorkLots(
  db: Database,
  query: Omit<JobWorkLotsQuery, "cursor">,
  scope: string,
  cursor?: JobWorkLotCursor,
  /** Counts belong to the list itself, not to a form that offers its lots. */
  counted = true,
): Promise<JobWorkLotsPage> {
  const base = and(
    liveLots(query.company),
    query.ids?.length ? inArray(jobWorkLots.id, query.ids) : undefined,
    query.worker ? eq(jobWorkLots.jobWorkerId, query.worker) : undefined,
    query.first ? gte(jobWorkLots.date, query.first) : undefined,
    query.last ? lte(jobWorkLots.date, query.last) : undefined,
    query.order
      ? exists(
          db
            .select({ lotId: jobWorkLotOrders.lotId })
            .from(jobWorkLotOrders)
            .where(
              and(
                eq(jobWorkLotOrders.lotId, jobWorkLots.id),
                eq(jobWorkLotOrders.orderId, query.order),
              ),
            ),
        )
      : undefined,
    query.redyeOf?.length
      ? exists(
          db
            .select({ lotId: jobWorkRedyes.targetLotId })
            .from(jobWorkRedyes)
            .where(
              and(
                eq(jobWorkRedyes.targetLotId, jobWorkLots.id),
                inArray(jobWorkRedyes.sourceLotId, query.redyeOf),
              ),
            ),
        )
      : undefined,
    query.unassigned
      ? not(
          exists(
            db
              .select({ lotId: jobWorkLotOrders.lotId })
              .from(jobWorkLotOrders)
              .where(eq(jobWorkLotOrders.lotId, jobWorkLots.id)),
          ),
        )
      : undefined,
    ...registerWords(query.q).map((word) =>
      or(
        containsWord(word, jobWorkLots.lotNo, jobWorkLots.denier),
        exists(
          db
            .select({ id: parties.id })
            .from(parties)
            .where(
              and(
                eq(parties.id, jobWorkLots.jobWorkerId),
                containsWord(word, parties.name),
              ),
            ),
        ),
        exists(
          db
            .select({ id: colors.id })
            .from(colors)
            .where(
              and(
                eq(colors.id, jobWorkLots.colorId),
                containsWord(word, colors.name),
              ),
            ),
        ),
      ),
    ),
  );

  const stateCondition =
    query.state === "out"
      ? isNull(jobWorkLots.closedAt)
      : query.state === "returned"
        ? isNotNull(jobWorkLots.closedAt)
        : undefined;

  const cursorCondition = cursor
    ? or(
        lt(jobWorkLots.date, cursor.date),
        and(eq(jobWorkLots.date, cursor.date), lt(jobWorkLots.id, cursor.id)),
      )
    : undefined;

  const pageSize = query.ids?.length
    ? Math.max(REGISTER_BATCH, query.ids.length)
    : REGISTER_BATCH;
  const [rows, summary] = await Promise.all([
    selectLots(db)
      .where(and(base, stateCondition, cursorCondition))
      .orderBy(desc(jobWorkLots.date), desc(jobWorkLots.id))
      .limit(pageSize + 1),
    counted && !cursor ? countLots(db, query, base) : null,
  ]);

  const page = rows.slice(0, pageSize);
  const last = page.at(-1)?.lot;

  return {
    lots: await presentLots(db, page, true),
    next:
      last && rows.length > pageSize
        ? { scope, date: last.date, id: last.id }
        : null,
    summary,
  };
}

/** Lots that still have rejected cones to send again or remove. */
export async function listJobWorkRejects(
  db: Database,
  companyId: string,
): Promise<{ rejects: JobWorkRejectItem[] }> {
  const rejected = sql`(select coalesce(sum(${jobWorkReturns.rejectedCones}), 0) from ${jobWorkReturns} where ${jobWorkReturns.lotId} = ${jobWorkLots.id})`;
  const lots = await selectLots(db)
    .where(
      and(
        liveLots(companyId),
        sql`${rejected} > ${jobWorkLots.rejectsRemovedCones}`,
      ),
    )
    .orderBy(desc(jobWorkLots.date), desc(jobWorkLots.id));
  const presented = await presentLots(db, lots, false);
  return { rejects: presented.flatMap(rejectItem) };
}

/** What each job worker was sent, gave back and still has. */
export async function listJobWorkWorkers(
  db: Database,
  companyId: string,
): Promise<{ workers: JobWorkWorkerSummary[] }> {
  const live = liveLots(companyId);
  const [lots, returns, assigned] = await Promise.all([
    db
      .select({
        id: jobWorkLots.id,
        jobWorkerId: jobWorkLots.jobWorkerId,
        jobWorkerName: parties.name,
        date: jobWorkLots.date,
        sentCones: jobWorkLots.sentCones,
        sentKg: jobWorkLots.sentKg,
        closedAt: jobWorkLots.closedAt,
        lostCones: jobWorkLots.lostCones,
        lostKg: jobWorkLots.lostKg,
        rejectsRemovedCones: jobWorkLots.rejectsRemovedCones,
      })
      .from(jobWorkLots)
      .leftJoin(parties, eq(parties.id, jobWorkLots.jobWorkerId))
      .where(live),
    db
      .select({
        lotId: jobWorkReturns.lotId,
        cones: jobWorkReturns.cones,
        kg: jobWorkReturns.kg,
        rejectedCones: jobWorkReturns.rejectedCones,
        rejectedKg: jobWorkReturns.rejectedKg,
      })
      .from(jobWorkReturns)
      .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkReturns.lotId))
      .where(live),
    db
      .selectDistinct({ lotId: jobWorkLotOrders.lotId })
      .from(jobWorkLotOrders)
      .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkLotOrders.lotId))
      .where(and(live, isNull(jobWorkLots.closedAt))),
  ]);
  const returnsByLot = groupBy(returns, (row) => row.lotId);
  const withOrder = new Set(assigned.map((row) => row.lotId));
  return {
    workers: summarizeWorkers(
      lots.map((lot) => ({
        ...lot,
        jobWorkerName: lot.jobWorkerName ?? "",
        ...computeLotState(lot, returnsByLot.get(lot.id) ?? []),
        hasOrder: withOrder.has(lot.id),
      })),
    ),
  };
}

// ── Checks a save and a restore share ───────────────────────────────────────

/** Names each order a lot is for; a wrong one refuses the save. */
async function resolveAllocations(
  tx: Transaction,
  companyId: string,
  allocations: readonly Pick<JobWorkAllocation, "orderId" | "cones">[],
  /** An order deleted since may stay where it already was. */
  linked: readonly string[],
): Promise<JobWorkAllocation[]> {
  if (!allocations.length) return [];
  const rows = await tx
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      partyName: parties.name,
    })
    .from(orders)
    .innerJoin(parties, eq(parties.id, orders.partyId))
    .where(
      and(
        inArray(orders.id, [...new Set(allocations.map((row) => row.orderId))]),
        eq(orders.companyId, companyId),
        or(isNull(orders.deletedAt), inArray(orders.id, [...linked])),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return allocations.map(({ orderId, cones }) => {
    const order = byId.get(orderId);
    if (!order) throw new RegisterError("invalid_request", 400);
    return {
      orderId,
      orderNo: order.orderNo,
      partyName: order.partyName,
      cones,
    };
  });
}

/** A live lot number belongs to one lot of the firm. */
async function assertLotNosFree(
  tx: Transaction,
  companyId: string,
  recordId: string,
  lotNos: readonly string[],
): Promise<void> {
  const wanted = [...new Set(lotNos.map(lotKey))];
  if (wanted.length !== lotNos.length)
    throw new RegisterError("lot_number_taken", 409);
  const taken = await tx
    .select({ recordId: jobWorkLots.recordId })
    .from(jobWorkLots)
    .where(
      and(
        liveLots(companyId),
        inArray(sql`lower(trim(${jobWorkLots.lotNo}))`, wanted),
      ),
    );
  if (taken.some((row) => row.recordId !== recordId))
    throw new RegisterError("lot_number_taken", 409);
}

/**
 * Rejects are sent again only once: every lot of the record together may take
 * no more than its source lots still have. Answers the source lot numbers.
 */
async function assertRejectsAvailable(
  tx: Transaction,
  companyId: string,
  /** The record's own lots, whose earlier share is given back first. */
  ownLotIds: ReadonlySet<string>,
  redyeOf: readonly { lotId: string; cones: number }[],
): Promise<Map<string, string>> {
  if (!redyeOf.length) return new Map();
  const wanted = conesByLot(redyeOf);
  const sourceIds = [...wanted.keys()];
  const sources = await tx
    .select()
    .from(jobWorkLots)
    .where(and(inArray(jobWorkLots.id, sourceIds), liveLots(companyId)));
  const rejected = conesByLot(
    await tx
      .select({
        lotId: jobWorkReturns.lotId,
        cones: jobWorkReturns.rejectedCones,
      })
      .from(jobWorkReturns)
      .where(inArray(jobWorkReturns.lotId, sourceIds)),
  );
  const used = conesByLot(
    (await redyedFrom(tx, sourceIds)).filter(
      (row) => !ownLotIds.has(row.targetLotId),
    ),
  );
  if (
    sources.length !== sourceIds.length ||
    sources.some(
      (lot) =>
        (wanted.get(lot.id) ?? 0) >
        (rejected.get(lot.id) ?? 0) -
          (used.get(lot.id) ?? 0) -
          lot.rejectsRemovedCones,
    )
  )
    throw new RegisterError("rejects_changed", 409);
  return new Map(sources.map((lot) => [lot.id, lot.lotNo]));
}

/** Which of these lots came back, were sent again or were delivered. */
async function readLotUse(
  tx: Transaction,
  lotIds: readonly string[],
): Promise<{ inUse: Set<string>; returns: Map<string, ReturnRow[]> }> {
  if (!lotIds.length) return { inUse: new Set(), returns: new Map() };
  const returns = await tx
    .select()
    .from(jobWorkReturns)
    .where(inArray(jobWorkReturns.lotId, [...lotIds]));
  const redyes = await redyedFrom(tx, lotIds);
  const deliveries = await tx
    .select({ lotId: deliveryLines.lotId })
    .from(deliveryLines)
    .where(
      and(
        inArray(deliveryLines.lotId, [...lotIds]),
        isNull(deliveryLines.deletedAt),
      ),
    );
  return {
    inUse: new Set(
      [...returns, ...redyes, ...deliveries].flatMap((row) => row.lotId ?? []),
    ),
    returns: groupBy(returns, (row) => row.lotId),
  };
}

/**
 * Hides or brings back a record's lots with the record. A lot in use cannot be
 * deleted, and a restored one needs its lot number and its rejects again.
 */
export async function syncJobWorkLotsDeletion(
  tx: Transaction,
  recordId: string,
  companyId: string,
  deletedAt: string | null,
  now: string,
): Promise<void> {
  const own = and(
    eq(jobWorkLots.recordId, recordId),
    eq(jobWorkLots.companyId, companyId),
  );
  const lots = await tx
    .select({ id: jobWorkLots.id, lotNo: jobWorkLots.lotNo })
    .from(jobWorkLots)
    .where(own);
  const lotIds = lots.map((lot) => lot.id);
  if (!lotIds.length) return;
  const sources = await tx
    .select({
      lotId: jobWorkRedyes.sourceLotId,
      cones: jobWorkRedyes.cones,
    })
    .from(jobWorkRedyes)
    .where(inArray(jobWorkRedyes.targetLotId, lotIds));
  if (deletedAt) {
    if ((await readLotUse(tx, lotIds)).inUse.size)
      throw new RegisterError("lot_in_use", 409);
  } else {
    await assertLotNosFree(
      tx,
      companyId,
      recordId,
      lots.map((lot) => lot.lotNo),
    );
    await assertRejectsAvailable(tx, companyId, new Set(lotIds), sources);
  }
  await tx.update(jobWorkLots).set({ deletedAt, updatedAt: now }).where(own);
  await recalculateOrdersOfLots(
    tx,
    companyId,
    [...lotIds, ...sources.map((row) => row.lotId)],
    now,
  );
}

// ── Saving a record ─────────────────────────────────────────────────────────

/** The record's lots with every number, name and total settled. */
async function settleLots(
  tx: Transaction,
  fields: JobWorkSave["fields"],
  existing: readonly LotRow[],
  colorNames: ReadonlyMap<string, string>,
  linkedOrders: readonly string[],
): Promise<JobWorkLotRecord[]> {
  const { companyId } = fields;
  const lotNos = await fillReservedNumbers(
    tx,
    companyId,
    LOT_COUNTER,
    fields.lots.map((lot) => lot.lotNo),
  );
  const boxNos = await fillReservedNumbers(
    tx,
    companyId,
    JW_BOX_COUNTER,
    fields.lots.flatMap((lot) => lot.boxes.map((box) => box.boxNo)),
  );
  const allocations = await resolveAllocations(
    tx,
    companyId,
    fields.lots.flatMap((lot) => lot.allocations),
    linkedOrders,
  );
  // Each saved lot is kept once, whatever the request repeats.
  const kept = new Set(existing.map((lot) => lot.id));
  let boxAt = 0;
  let allocationAt = 0;
  return fields.lots.map((lot, index) => {
    const boxes = lot.boxes.map((box) => ({ ...box, boxNo: boxNos[boxAt++] }));
    const id = lot.id && kept.delete(lot.id) ? lot.id : newRecordId();
    return {
      ...lot,
      id,
      lotNo: lotNos[index],
      denier: lot.denier.trim(),
      colorLabel: lot.colorId
        ? lot.colorLabel.trim() || colorNames.get(lot.colorId) || ""
        : "",
      allocations: allocations.slice(
        allocationAt,
        (allocationAt += lot.allocations.length),
      ),
      boxes,
      isRedye: lot.redyeOf.length > 0,
      ...computeLotTotals(boxes, fields.tareItems),
    };
  });
}

/** Writes the lot rows a record's lots are tracked by, replacing its old ones. */
async function writeLots(
  tx: Transaction,
  recordId: string,
  fields: JobWorkSave["fields"],
  existing: readonly LotRow[],
  saved: readonly JobWorkLotRecord[],
  returns: ReadonlyMap<string, ReturnRow[]>,
  now: string,
): Promise<void> {
  const savedIds = saved.map((lot) => lot.id);
  const existingIds = existing.map((lot) => lot.id);
  const oldOrders = existingIds.length
    ? await tx
        .select({ orderId: jobWorkLotOrders.orderId })
        .from(jobWorkLotOrders)
        .where(inArray(jobWorkLotOrders.lotId, existingIds))
    : [];
  const oldSources = existingIds.length
    ? await tx
        .select({ lotId: jobWorkRedyes.sourceLotId })
        .from(jobWorkRedyes)
        .where(inArray(jobWorkRedyes.targetLotId, existingIds))
    : [];
  if (existingIds.length) {
    await tx
      .delete(jobWorkLotOrders)
      .where(inArray(jobWorkLotOrders.lotId, existingIds));
    await tx
      .delete(jobWorkRedyes)
      .where(inArray(jobWorkRedyes.targetLotId, existingIds));
    const removed = existingIds.filter((id) => !savedIds.includes(id));
    if (removed.length)
      await tx.delete(jobWorkLots).where(inArray(jobWorkLots.id, removed));
  }

  const before = new Map(existing.map((lot) => [lot.id, lot]));
  const standing = (lot: JobWorkLotRecord) => {
    const old = before.get(lot.id);
    return old
      ? recalculateLotAfterSentChange(old, lot, returns.get(lot.id) ?? [], now)
      : { closedAt: null, lostCones: 0, lostKg: 0 };
  };
  const rows = saved.map((lot, position) => ({
    id: lot.id,
    recordId,
    companyId: fields.companyId,
    position,
    lotNo: lot.lotNo,
    denier: lot.denier,
    colorId: lot.colorId,
    jobWorkerId: fields.jobWorkerId,
    date: fields.date,
    sentCones: lot.sentCones,
    sentKg: lot.sentKg,
    isRedye: lot.isRedye ? 1 : 0,
    ...standing(lot),
    updatedAt: now,
  }));
  const { id: _id, ...changed } = rows[0];
  const columns = getColumns(jobWorkLots);
  // A lot already tracked keeps its returns and removed rejects.
  await tx
    .insert(jobWorkLots)
    .values(rows)
    .onDuplicateKeyUpdate({
      set: Object.fromEntries(
        (Object.keys(changed) as (keyof typeof changed)[]).map((key) => [
          key,
          sql`values(${sql.identifier(columns[key].name)})`,
        ]),
      ),
    });
  const allocations = saved.flatMap((lot) =>
    lot.allocations.map(({ orderId, cones }, position) => ({
      lotId: lot.id,
      orderId,
      cones,
      position,
    })),
  );
  if (allocations.length) await tx.insert(jobWorkLotOrders).values(allocations);
  const redyes = saved.flatMap((lot) =>
    [...conesByLot(lot.redyeOf)].map(([sourceLotId, cones]) => ({
      sourceLotId,
      targetLotId: lot.id,
      cones,
    })),
  );
  if (redyes.length) await tx.insert(jobWorkRedyes).values(redyes);

  await recalculateOrdersOfLots(
    tx,
    fields.companyId,
    [
      ...savedIds,
      ...oldSources.map((row) => row.lotId),
      ...redyes.map((row) => row.sourceLotId),
    ],
    now,
    oldOrders.map((row) => row.orderId),
  );
}

/** Creates or updates a job work record with its lots. */
export function saveJobWorkRecord(
  db: Database,
  auth: Actor,
  input: JobWorkSave,
  id: string | null,
  operation: StockOperationReference,
): Promise<{ id: string }> {
  const save = async (tx: Transaction) => {
    const { fields, typedNumber } = input;
    const { companyId } = fields;
    const draftId = input.draftId ?? null;
    // A draft has no number of its own, so it always takes the next one.
    if (
      (id === null) !== (input.revision === null) ||
      (draftId && (id !== null || typedNumber)) ||
      (typedNumber && !fields.makeChallan)
    )
      throw new RegisterError("invalid_request", 400);
    await lockCompany(tx, companyId);
    if (draftId)
      await lockDraftForConversion(tx, companyId, draftId, "job_work");

    let previous: JobWorkRecord | null = null;
    let existing: LotRow[] = [];
    if (id) {
      const [row] = await tx
        .select({ data: operationRecords.data })
        .from(operationRecords)
        .where(
          and(
            eq(operationRecords.id, id),
            eq(operationRecords.kind, "job_work"),
            eq(operationRecords.companyId, companyId),
            isNull(operationRecords.deletedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!row) throw new RegisterError("not_found", 404);
      previous = jobWorkRecordSchema.parse(JSON.parse(row.data));
      if (previous.revision !== input.revision)
        throw new RegisterError("operation_revision_changed", 409);
      existing = await tx
        .select()
        .from(jobWorkLots)
        .where(and(eq(jobWorkLots.recordId, id), liveLots(companyId)))
        .for("update");
    }

    const colorNames = await validateColors(
      tx,
      fields.lots.map((lot) => lot.colorId),
      // A color deleted since the last save may stay where it already was.
      new Set(previous?.lots.flatMap((lot) => lot.colorId ?? [])),
    );
    const sameWorker = previous?.jobWorkerId === fields.jobWorkerId;
    const jobWorkerName = await validateJobWorker(tx, fields.jobWorkerId, {
      allowDeleted: sameWorker,
    });
    const location = await validateDeliveryLocation(
      tx,
      fields.jobWorkerId,
      fields.deliveryLocationId,
      {
        allowMissing:
          sameWorker &&
          previous?.deliveryLocationId === fields.deliveryLocationId,
        fallbackLabel: previous?.deliveryLocationLabel,
      },
    );

    const recordId = id ?? newRecordId();
    const now = new Date().toISOString();
    const lots = await settleLots(
      tx,
      fields,
      existing,
      colorNames,
      previous?.lots.flatMap((lot) =>
        lot.allocations.map((row) => row.orderId),
      ) ?? [],
    );
    await assertLotNosFree(
      tx,
      companyId,
      recordId,
      lots.map((lot) => lot.lotNo),
    );
    // A lot in use stays, and is never cut below what came back. More may have
    // come back than was sent, and such a lot can still be saved as it is.
    const use = await readLotUse(
      tx,
      existing.map((lot) => lot.id),
    );
    const savedById = new Map(lots.map((lot) => [lot.id, lot]));
    for (const { id: lotId, sentCones } of existing) {
      if (!use.inUse.has(lotId)) continue;
      const lot = savedById.get(lotId);
      const returned = (use.returns.get(lotId) ?? []).reduce(
        (sum, row) => sum + (row.cones ?? 0),
        0,
      );
      if (
        !lot ||
        (lot.sentCones !== null &&
          lot.sentCones < Math.min(returned, sentCones ?? returned))
      )
        throw new RegisterError("lot_in_use", 409);
    }
    const sourceNos = await assertRejectsAvailable(
      tx,
      companyId,
      new Set(existing.map((lot) => lot.id)),
      lots.flatMap((lot) => lot.redyeOf),
    );
    for (const lot of lots)
      lot.redyeOf = lot.redyeOf.map((ref) => ({
        ...ref,
        lotNo: sourceNos.get(ref.lotId) ?? ref.lotNo,
      }));

    // A challan keeps its type; "No challan" gives its number up.
    const typeId = fields.makeChallan ? (fields.typeId ?? "") : null;
    if (previous?.challanNo && typeId !== null && previous.typeId !== typeId)
      throw new RegisterError("invalid_request", 400);
    const numbered =
      typeId === null
        ? { challanNo: null, typeName: "" }
        : await claimChallanNumber(tx, {
            company: companyId,
            recordId,
            typeId,
            challanType: "job_work",
            date: fields.date,
            typed: typedNumber,
            previous: previous?.challanNo
              ? { ...previous, typeId, challanNo: previous.challanNo }
              : null,
          });
    if (previous?.challanNo && typeId === null)
      await releaseChallanNumbers(tx, [recordId]);

    const record = jobWorkRecordSchema.parse({
      ...fields,
      challanNo: numbered.challanNo,
      typeName: numbered.typeName,
      id: recordId,
      typeId,
      jobWorkerName,
      deliveryLocationLabel: location.address,
      revision: (previous?.revision ?? 0) + 1,
      updatedAt: now,
      financialYear: financialYearLabel(fields.date),
      reason: input.reason.trim(),
      lots,
      ...jobWorkTotals(lots, fields.tareItems),
    });
    const values = {
      date: record.date,
      data: JSON.stringify(record),
      updatedAt: now,
    };
    if (previous)
      await tx
        .update(operationRecords)
        .set(values)
        .where(eq(operationRecords.id, recordId));
    else
      await tx
        .insert(operationRecords)
        .values({ ...values, id: recordId, companyId, kind: "job_work" });
    await writeLots(tx, recordId, fields, existing, lots, use.returns, now);
    if (draftId)
      await tx.delete(challanDrafts).where(eq(challanDrafts.id, draftId));
    await recordHistory(tx, historyActor(auth), [
      jobWorkHistory(
        previous ? "edited" : "added",
        { id: recordId, companyId, title: jobWorkTitle(record) },
        previous ? jobWorkChanges(previous, record) : undefined,
      ),
    ]);
    return { id: recordId };
  };
  return businessTransaction(db, auth, (tx) =>
    executeStockOperation(
      tx,
      {
        ...operation,
        userId: auth.userId,
        scope: "job_work.save",
        payload: { id, input },
      },
      operationRequestResultSchema,
      () => save(tx),
    ),
  );
}

// ── Changing one lot ────────────────────────────────────────────────────────

async function lockLot(
  tx: Transaction,
  companyId: string,
  lotId: string,
): Promise<LotRow> {
  const [lot] = await tx
    .select()
    .from(jobWorkLots)
    .where(and(eq(jobWorkLots.id, lotId), liveLots(companyId)))
    .limit(1)
    .for("update");
  if (!lot) throw new RegisterError("not_found", 404);
  return lot;
}

async function lockReturn(
  tx: Transaction,
  companyId: string,
  returnId: string,
): Promise<ReturnRow> {
  const [row] = await tx
    .select()
    .from(jobWorkReturns)
    .where(
      and(
        eq(jobWorkReturns.id, returnId),
        eq(jobWorkReturns.companyId, companyId),
      ),
    )
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
  return row;
}

const lotReturns = (tx: Transaction, lotId: string) =>
  tx.select().from(jobWorkReturns).where(eq(jobWorkReturns.lotId, lotId));

type LotChange = (
  tx: Transaction,
  now: string,
) => Promise<{
  lot: LotRow;
  set?: Partial<LotRow>;
  /** Orders the lot is no longer for. */
  leftOrderIds?: string[];
  history: (lot: JobWorkLotStateRecord) => HistoryRecord;
}>;

async function presentLot(
  tx: Transaction,
  companyId: string,
  lotId: string,
): Promise<JobWorkLotStateRecord> {
  const [lot] = await presentLots(
    tx,
    await selectLots(tx).where(
      and(eq(jobWorkLots.id, lotId), liveLots(companyId)),
    ),
    true,
  );
  if (!lot) throw new RegisterError("not_found", 404);
  return lot;
}

/**
 * One change to one lot: locks the firm, saves the lot's new columns, works its
 * orders out again, writes History and answers the lot as it is now.
 */
async function applyLotChange(
  tx: Transaction,
  auth: Actor,
  companyId: string,
  change: LotChange,
): Promise<JobWorkLotStateRecord> {
  await lockCompany(tx, companyId);
  const now = new Date().toISOString();
  const { lot, set, leftOrderIds, history } = await change(tx, now);
  await tx
    .update(jobWorkLots)
    .set({ ...set, updatedAt: now })
    .where(eq(jobWorkLots.id, lot.id));
  await recalculateOrdersOfLots(tx, companyId, [lot.id], now, leftOrderIds);
  const presented = await presentLot(tx, companyId, lot.id);
  await recordHistory(tx, historyActor(auth), [history(presented)]);
  return presented;
}

/** A change that is safe to send twice: it sets values, never adds to them. */
function changeLot(
  db: Database,
  auth: Actor,
  companyId: string,
  change: LotChange,
): Promise<{ lot: JobWorkLotStateRecord }> {
  return businessTransaction(db, auth, async (tx) => ({
    lot: await applyLotChange(tx, auth, companyId, change),
  }));
}

/**
 * A change that adds something, so it runs once for its save reference. A
 * repeat answers the first save's id with the lot as it is now.
 */
function changeLotOnce(
  db: Database,
  auth: Actor,
  target: { companyId: string; lotId: string; id: string },
  operation: StockOperationReference & { scope: string; input: unknown },
  change: LotChange,
): Promise<{ id: string; lot: JobWorkLotStateRecord }> {
  const { companyId, lotId } = target;
  const { scope, input, ...reference } = operation;
  return businessTransaction(db, auth, async (tx) => {
    const saved: JobWorkLotStateRecord[] = [];
    const { id } = await executeStockOperation(
      tx,
      {
        ...reference,
        userId: auth.userId,
        scope,
        payload: { companyId, lotId, input },
      },
      operationRequestResultSchema,
      async () => {
        saved.push(await applyLotChange(tx, auth, companyId, change));
        return { id: target.id };
      },
    );
    return { id, lot: saved[0] ?? (await presentLot(tx, companyId, lotId)) };
  });
}

/** Records one return and settles whether the lot is closed. */
export async function createJobWorkReturn(
  db: Database,
  auth: Actor,
  companyId: string,
  lotId: string,
  input: Omit<JobWorkReturnCreate, "company">,
  operation: StockOperationReference,
): Promise<{ return: JobWorkReturnRecord; lot: JobWorkLotStateRecord }> {
  const fields = returnFields(input);
  const id = newRecordId();
  const saved = await changeLotOnce(
    db,
    auth,
    { companyId, lotId, id },
    { ...operation, scope: "job_work.return", input },
    async (tx, now) => {
      const lot = await lockLot(tx, companyId, lotId);
      // Someone else returned it meanwhile; a second count would double it.
      if (lot.closedAt) throw new RegisterError("operation_revision_changed");
      assertLotSeen(lot, input.lotUpdatedAt);
      const set = computeReturnOutcome(
        lot,
        await lotReturns(tx, lotId),
        { ...fields, rest: input.rest ?? "pending" },
        now,
      );
      await tx.insert(jobWorkReturns).values({
        ...fields,
        id,
        lotId,
        companyId,
        createdBy: auth.userId,
        createdAt: now,
      });
      return {
        lot,
        set,
        history: (after) =>
          jobWorkHistory("added", {
            id,
            companyId,
            title: `Return on ${jobWorkLotTitle(after)}`,
          }),
      };
    },
  );
  return withReturn(saved, saved.id);
}

/** The saved return beside its lot, as the form that saved it expects. */
function withReturn(result: { lot: JobWorkLotStateRecord }, id: string) {
  const saved = result.lot.returns?.find((row) => row.id === id);
  if (!saved) throw new RegisterError("not_found", 404);
  return { return: saved, lot: result.lot };
}

/** Changes one return and settles its lot again. */
export async function updateJobWorkReturn(
  db: Database,
  auth: Actor,
  companyId: string,
  returnId: string,
  input: Omit<JobWorkReturnUpdate, "company">,
): Promise<{ return: JobWorkReturnRecord; lot: JobWorkLotStateRecord }> {
  const fields = returnFields(input);
  const result = await changeLot(db, auth, companyId, async (tx, now) => {
    const before = await lockReturn(tx, companyId, returnId);
    const lot = await lockLot(tx, companyId, before.lotId);
    assertLotSeen(lot, input.lotUpdatedAt, sameReturn(before, fields));
    await tx
      .update(jobWorkReturns)
      .set(fields)
      .where(eq(jobWorkReturns.id, returnId));
    const set = recalculateLotAfterReturnChange(
      lot,
      await lotReturns(tx, lot.id),
      now,
      input.rest,
    );
    return {
      lot,
      set,
      history: (after) =>
        jobWorkHistory(
          "edited",
          {
            id: returnId,
            companyId,
            title: `Return on ${jobWorkLotTitle(after)}`,
          },
          [...returnChanges(before, fields), ...lotStateChanges(lot, set)],
        ),
    };
  });
  return withReturn(result, returnId);
}

/** Undoes one return and settles its lot again. */
export function deleteJobWorkReturn(
  db: Database,
  auth: Actor,
  companyId: string,
  returnId: string,
): Promise<{ lot: JobWorkLotStateRecord }> {
  return changeLot(db, auth, companyId, async (tx, now) => {
    const { lotId } = await lockReturn(tx, companyId, returnId);
    const lot = await lockLot(tx, companyId, lotId);
    await tx.delete(jobWorkReturns).where(eq(jobWorkReturns.id, returnId));
    return {
      lot,
      set: recalculateLotAfterReturnDeleted(
        lot,
        await lotReturns(tx, lot.id),
        now,
      ),
      history: (after) =>
        jobWorkHistory("deleted", {
          id: returnId,
          companyId,
          title: `Return on ${jobWorkLotTitle(after)}`,
        }),
    };
  });
}

/**
 * Marks lots as returned without counting. A lot someone already closed is left
 * as it is, so a second tap never adds a second return.
 */
export async function createBulkJobWorkReturns(
  db: Database,
  auth: Actor,
  companyId: string,
  input: Omit<JobWorkBulkReturn, "company">,
): Promise<{ lots: JobWorkLotStateRecord[]; returnIds: string[] }> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, companyId);
    const lotIds = [...new Set(input.lotIds)];
    const chosen = inArray(jobWorkLots.id, lotIds);
    const lots = await tx
      .select({ id: jobWorkLots.id, closedAt: jobWorkLots.closedAt })
      .from(jobWorkLots)
      .where(and(chosen, liveLots(companyId)))
      .for("update");
    if (lots.length !== lotIds.length)
      throw new RegisterError("not_found", 404);
    const now = new Date().toISOString();
    const returns = new Map(
      lots.flatMap((lot) =>
        lot.closedAt ? [] : [[lot.id, newRecordId()] as const],
      ),
    );
    const openIds = [...returns.keys()];
    if (openIds.length) {
      await tx.insert(jobWorkReturns).values(
        [...returns].map(([lotId, id]) => ({
          ...returnFields({ date: input.date }),
          id,
          lotId,
          companyId,
          createdBy: auth.userId,
          createdAt: now,
        })),
      );
      await tx
        .update(jobWorkLots)
        .set({ closedAt: now, updatedAt: now })
        .where(inArray(jobWorkLots.id, openIds));
      await recalculateOrdersOfLots(tx, companyId, openIds, now);
    }
    const presented = await presentLots(
      tx,
      await selectLots(tx).where(chosen).orderBy(asc(jobWorkLots.id)),
      true,
    );
    await recordHistory(
      tx,
      historyActor(auth),
      presented.flatMap((lot) => {
        const id = returns.get(lot.id);
        return id
          ? [
              jobWorkHistory("added", {
                id,
                companyId,
                title: `Return on ${jobWorkLotTitle(lot)}`,
              }),
            ]
          : [];
      }),
    );
    return { lots: presented, returnIds: [...returns.values()] };
  });
}

/** Opens a closed lot again. */
export function reopenJobWorkLot(
  db: Database,
  auth: Actor,
  companyId: string,
  lotId: string,
): Promise<{ lot: JobWorkLotStateRecord }> {
  return changeLot(db, auth, companyId, async (tx) => {
    const lot = await lockLot(tx, companyId, lotId);
    const set = { closedAt: null, lostCones: 0, lostKg: 0 };
    return {
      lot,
      set,
      history: (after) =>
        jobWorkHistory(
          "edited",
          { id: lotId, companyId, title: jobWorkLotTitle(after) },
          lotStateChanges(lot, set),
        ),
    };
  });
}

/** Gives a sent lot its color, its orders or both. */
export function assignJobWorkLot(
  db: Database,
  auth: Actor,
  companyId: string,
  lotId: string,
  input: Omit<JobWorkLotAssign, "company">,
): Promise<{ lot: JobWorkLotStateRecord }> {
  return changeLot(db, auth, companyId, async (tx, now) => {
    const lot = await lockLot(tx, companyId, lotId);
    const [row] = await tx
      .select({ data: operationRecords.data })
      .from(operationRecords)
      .where(eq(operationRecords.id, lot.recordId))
      .limit(1)
      .for("update");
    if (!row) throw new RegisterError("not_found", 404);
    const before = jobWorkRecordSchema.parse(JSON.parse(row.data));
    const allocations =
      before.lots.find((item) => item.id === lotId)?.allocations ?? [];
    assertLotSeen(
      lot,
      input.lotUpdatedAt,
      sameAssignment({ colorId: lot.colorId, allocations }, input),
    );
    const change: Partial<JobWorkLotRecord> = {};
    let leftOrderIds: string[] = [];
    if (input.colorId !== undefined) {
      const names = await validateColors(
        tx,
        [input.colorId],
        new Set(lot.colorId ? [lot.colorId] : []),
      );
      change.colorId = input.colorId;
      change.colorLabel = names.get(input.colorId ?? "") ?? "";
    }
    if (input.allocations !== undefined) {
      const own = eq(jobWorkLotOrders.lotId, lotId);
      const old = await tx
        .select({ orderId: jobWorkLotOrders.orderId })
        .from(jobWorkLotOrders)
        .where(own);
      leftOrderIds = old.map((item) => item.orderId);
      const allocations = await resolveAllocations(
        tx,
        companyId,
        input.allocations,
        leftOrderIds,
      );
      change.allocations = allocations;
      await tx.delete(jobWorkLotOrders).where(own);
      if (allocations.length)
        await tx.insert(jobWorkLotOrders).values(
          allocations.map(({ orderId, cones }, position) => ({
            lotId,
            orderId,
            cones,
            position,
          })),
        );
    }
    // The printed record shows the same color and orders as its lot.
    const after: JobWorkRecord = {
      ...before,
      revision: before.revision + 1,
      updatedAt: now,
      lots: before.lots.map((item) =>
        item.id === lotId ? { ...item, ...change } : item,
      ),
    };
    await tx
      .update(operationRecords)
      .set({ data: JSON.stringify(after), updatedAt: now })
      .where(eq(operationRecords.id, lot.recordId));
    return {
      lot,
      set: input.colorId === undefined ? {} : { colorId: input.colorId },
      leftOrderIds,
      history: (presented) =>
        jobWorkHistory(
          "edited",
          { id: lotId, companyId, title: jobWorkLotTitle(presented) },
          jobWorkChanges(before, after),
        ),
    };
  });
}

/** Takes rejects off the list, or puts them back with a negative count. */
export async function removeJobWorkRejects(
  db: Database,
  auth: Actor,
  companyId: string,
  lotId: string,
  input: Omit<JobWorkRejectRemove, "company">,
  operation: StockOperationReference,
): Promise<{ lot: JobWorkLotStateRecord }> {
  const { lot } = await changeLotOnce(
    db,
    auth,
    { companyId, lotId, id: lotId },
    { ...operation, scope: "job_work.rejects", input },
    async (tx) => {
      const lot = await lockLot(tx, companyId, lotId);
      const { availableRejectsCones } = computeLotState(
        lot,
        await lotReturns(tx, lotId),
        conesByLot(await redyedFrom(tx, [lotId])).get(lotId) ?? 0,
      );
      const removed = lot.rejectsRemovedCones + input.cones;
      if (removed < 0 || input.cones > availableRejectsCones)
        throw new RegisterError("rejects_changed", 409);
      return {
        lot,
        set: { rejectsRemovedCones: removed },
        history: (after) =>
          jobWorkHistory(
            "edited",
            { id: lotId, companyId, title: jobWorkLotTitle(after) },
            historyChanges(
              { "Rejects removed": showCount(lot.rejectsRemovedCones) },
              { "Rejects removed": showCount(removed) },
            ),
          ),
      };
    },
  );
  return { lot };
}
