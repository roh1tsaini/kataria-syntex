/**
 * Server module for the new Job Work flow (`job_work` operation records, lots,
 * returns, rejects, re-dyeing, workers, next numbers, past cones), Order rows
 * progress/register, and Tracker.
 */
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  gt,
  lt,
  lte,
  ne,
  not,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  JOB_WORK_SERIES,
  formatOperationNumber,
} from "@kataria-syntex/shared/challan-core";
import { operationRequestResultSchema } from "@kataria-syntex/shared/challan";
import {
  DC_BOX_COUNTER,
  JW_BOX_COUNTER,
  LOT_COUNTER,
  computeLotState,
  computeLotTotals,
  computeOrderRowProgress,
  computeOrderRowStage,
  computeReturnOutcome,
  computeWeightDiffKg,
  orderRowNeeds,
  recalculateLotAfterReturnChange,
  type OrderRowNeed,
  type OrderRowNeeds,
  type OrderRowProgress,
  type OrderRowStage,
} from "@kataria-syntex/shared/flow-core";
import {
  jobWorkRecordSchema,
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
  type OrderRowCursor,
  type OrderRowItem,
  type OrderRowPage,
  type OrderRowRegisterQuery,
  type TrackerCursor,
  type TrackerEntry,
  type TrackerQuery,
  type TrackerResponse,
  type TrackerTotals,
} from "@kataria-syntex/shared/job-work-flow";
import {
  deriveOrderStatus,
  formatOrderNumber,
  ORDER_STATUSES,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import {
  financialYearKey,
  financialYearLabel,
} from "@kataria-syntex/shared/print-format";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { roundKg } from "@kataria-syntex/shared/weight";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import {
  challanDrafts,
  colors,
  companies,
  deliveryLines,
  jobWorkLotOrders,
  jobWorkLots,
  jobWorkRedyes,
  jobWorkReturns,
  operationRecords,
  operationSequences,
  operationSeriesSettings,
  orderLineProgress,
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
import { executeStockOperation } from "../lib/stock-operation";
import { generateId } from "../lib/token";
import { lockDraftForConversion } from "./challan-drafts";
import {
  bumpReservedCounterPast,
  peekReservedCounter,
  takeReservedCounter,
} from "./flow-counters";
import {
  historyActor,
  historyChanges,
  recordHistory,
  showCount,
  type HistoryRecord,
} from "./history";
import { validateDeliveryLocation, validateJobWorker } from "./job-work";
import {
  jobWorkChanges,
  jobWorkHistory,
  jobWorkLotTitle,
  jobWorkTitle,
  lotStateChanges,
  returnChanges,
} from "./job-work-history";
import { orderHistory, orderStatusChanges } from "./order-history";
import { RegisterError } from "./operation-register-rules";

type LotRow = typeof jobWorkLots.$inferSelect;
type LotOrderRow = typeof jobWorkLotOrders.$inferSelect;
type ReturnRow = typeof jobWorkReturns.$inferSelect;

function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

async function lockCompany(tx: Transaction, companyId: string): Promise<void> {
  const [row] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!row) throw new RegisterError("not_found", 404);
}

async function validateColorIds(
  tx: Transaction,
  colorIds: readonly (string | null)[],
  allowedDeleted: ReadonlySet<string> = new Set(),
): Promise<Map<string, string>> {
  const unique = [
    ...new Set(colorIds.flatMap((id) => (id ? [id] : []))),
  ].sort();
  if (!unique.length) return new Map();
  const rows = await tx
    .select({ id: colors.id, name: colors.name, deletedAt: colors.deletedAt })
    .from(colors)
    .where(inArray(colors.id, unique))
    .orderBy(asc(colors.id))
    .for("update");
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const id of unique) {
    const found = byId.get(id);
    if (!found) throw new RegisterError("invalid_request", 400);
    if (found.deletedAt !== null && !allowedDeleted.has(id)) {
      throw new RegisterError("invalid_request", 400);
    }
  }
  return new Map(rows.map((row) => [row.id, row.name]));
}

async function peekSeriesChallan(
  db: Db,
  companyId: string,
  date: string,
): Promise<string> {
  const [setting] = await db
    .select({
      reset: operationSeriesSettings.resetOnFinancialYear,
      prefix: operationSeriesSettings.prefix,
      suffix: operationSeriesSettings.suffix,
    })
    .from(operationSeriesSettings)
    .where(
      and(
        eq(operationSeriesSettings.companyId, companyId),
        eq(operationSeriesSettings.series, JOB_WORK_SERIES.send),
      ),
    )
    .limit(1);
  const reset = Boolean(setting?.reset);
  const prefix = setting?.prefix ?? JOB_WORK_SERIES.send;
  const suffix = setting?.suffix ?? "";
  const fyBucket = reset ? financialYearKey(date) : "";
  const [seq] = await db
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(
      and(
        eq(operationSequences.scope, companyId),
        eq(operationSequences.series, JOB_WORK_SERIES.send),
        eq(operationSequences.financialYear, fyBucket),
      ),
    )
    .limit(1);
  const next = seq?.next ?? 1;
  return formatOperationNumber(prefix, next, suffix);
}

async function allocateJobWorkChallanNo(
  tx: Transaction,
  companyId: string,
  date: string,
): Promise<string> {
  const [setting] = await tx
    .select({
      reset: operationSeriesSettings.resetOnFinancialYear,
      prefix: operationSeriesSettings.prefix,
      suffix: operationSeriesSettings.suffix,
    })
    .from(operationSeriesSettings)
    .where(
      and(
        eq(operationSeriesSettings.companyId, companyId),
        eq(operationSeriesSettings.series, JOB_WORK_SERIES.send),
      ),
    )
    .limit(1)
    .for("update");
  const reset = Boolean(setting?.reset);
  const prefix = setting?.prefix ?? JOB_WORK_SERIES.send;
  const suffix = setting?.suffix ?? "";
  const year = financialYearKey(date);
  const fyBucket = reset ? year : "";

  await tx
    .insert(operationSequences)
    .values({
      scope: companyId,
      series: JOB_WORK_SERIES.send,
      financialYear: fyBucket,
      nextNumber: 1,
    })
    .onDuplicateKeyUpdate({ set: { scope: companyId } });

  const predicate = and(
    eq(operationSequences.scope, companyId),
    eq(operationSequences.series, JOB_WORK_SERIES.send),
    eq(operationSequences.financialYear, fyBucket),
  );
  const [row] = await tx
    .select({ next: operationSequences.nextNumber })
    .from(operationSequences)
    .where(predicate)
    .for("update");
  if (!row || row.next + 1 > 2_147_483_647) {
    throw new RegisterError("operation_number_unavailable");
  }
  await tx
    .update(operationSequences)
    .set({ nextNumber: row.next + 1 })
    .where(predicate);

  const otherBucket = reset ? "" : year;
  await tx
    .insert(operationSequences)
    .values({
      scope: companyId,
      series: JOB_WORK_SERIES.send,
      financialYear: otherBucket,
      nextNumber: row.next + 1,
    })
    .onDuplicateKeyUpdate({
      set: {
        nextNumber: sql`greatest(${operationSequences.nextNumber}, ${row.next + 1})`,
      },
    });
  return formatOperationNumber(prefix, row.next, suffix);
}

/** Preview-only counter values for the Job Work and Delivery forms. */
export async function getNextNumbers(
  db: Database,
  companyId: string,
  date = todayIst(),
): Promise<NextNumbersPreview> {
  const [lot, jobBox, deliveryBox, jobChallan] = await Promise.all([
    peekReservedCounter(db, companyId, LOT_COUNTER),
    peekReservedCounter(db, companyId, JW_BOX_COUNTER),
    peekReservedCounter(db, companyId, DC_BOX_COUNTER),
    peekSeriesChallan(db, companyId, date),
  ]);
  return { lot, jobBox, deliveryBox, jobChallan };
}

/** Up to 8 most frequently used box cone counts from recent active lots. */
export async function getPastCones(
  db: Database,
  companyId: string,
  filters: { denier?: string; worker?: string },
): Promise<{ cones: number[] }> {
  const rows = await db
    .select({
      data: operationRecords.data,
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

  const denierKey = filters.denier?.trim().toLowerCase() || null;
  const counts = new Map<number, number>();
  for (const row of rows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.data);
    } catch {
      continue;
    }
    const rec = jobWorkRecordSchema.safeParse(parsed);
    if (!rec.success) continue;
    for (const lot of rec.data.lots) {
      if (denierKey && lot.denier.trim().toLowerCase() !== denierKey) continue;
      for (const box of lot.boxes) {
        const value = Number(box.cones);
        if (Number.isInteger(value) && value > 0) {
          counts.set(value, (counts.get(value) ?? 0) + 1);
        }
      }
    }
  }
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0] - a[0])
    .slice(0, 8)
    .map(([cones]) => cones);
  return { cones: top };
}

function recordTotals(lots: readonly JobWorkLotRecord[]) {
  let totalBoxes = 0;
  let hasCones = false;
  let totalCones = 0;
  let hasGross = false;
  let totalGross = 0;
  let totalLess = 0;
  let totalNet = 0;
  for (const lot of lots) {
    totalBoxes += lot.boxes.length;
    for (const box of lot.boxes) {
      if (box.cones && Number(box.cones) > 0) {
        hasCones = true;
        totalCones += Number(box.cones);
      }
      if (box.grossKg) {
        hasGross = true;
        const gross = Number(box.grossKg);
        const tare = box.tareKg ? Number(box.tareKg) : 0;
        totalGross += gross;
        totalLess += tare;
        totalNet += gross - tare;
      }
    }
  }
  return {
    totalLots: lots.length,
    totalBoxes,
    totalCones: hasCones ? Math.round(totalCones) : null,
    totalGrossKg: hasGross ? roundKg(totalGross) : null,
    totalLessKg: hasGross ? roundKg(totalLess) : null,
    totalNetKg: hasGross ? roundKg(totalNet) : null,
  };
}

/** Loads order line metadata (orderNo, partyName) for allocations. */
async function resolveAllocations(
  tx: Transaction,
  companyId: string,
  allocations: readonly {
    orderId: string;
    orderLineId: string;
    cones: number | null;
  }[],
): Promise<
  {
    orderId: string;
    orderLineId: string;
    orderNo: string;
    partyName: string;
    cones: number | null;
  }[]
> {
  if (!allocations.length) return [];
  const lineIds = [...new Set(allocations.map((alloc) => alloc.orderLineId))];
  const rows = await tx
    .select({
      lineId: orderLines.id,
      orderId: orders.id,
      orderNumber: orders.number,
      partyName: parties.name,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .innerJoin(parties, eq(parties.id, orders.partyId))
    .where(
      and(
        inArray(orderLines.id, lineIds),
        eq(orders.companyId, companyId),
        isNull(orders.deletedAt),
      ),
    );
  const byLine = new Map(rows.map((row) => [row.lineId, row]));
  return allocations.map((alloc) => {
    const info = byLine.get(alloc.orderLineId);
    if (!info || info.orderId !== alloc.orderId) {
      throw new RegisterError("invalid_request", 400);
    }
    return {
      orderId: info.orderId,
      orderLineId: info.lineId,
      orderNo: formatOrderNumber(info.orderNumber),
      partyName: info.partyName,
      cones: alloc.cones,
    };
  });
}

async function hydrateLotStates(
  db: Db,
  companyId: string,
  lots: readonly LotRow[],
  options: { includeReturns?: boolean } = {},
): Promise<JobWorkLotStateRecord[]> {
  if (!lots.length) return [];
  const lotIds = lots.map((lot) => lot.id);
  const recordIds = [...new Set(lots.map((lot) => lot.recordId))];
  const workerIds = [...new Set(lots.map((lot) => lot.jobWorkerId))];
  const colorIds = [
    ...new Set(lots.flatMap((lot) => (lot.colorId ? [lot.colorId] : []))),
  ];

  const [
    allocRows,
    returnRows,
    redyeOutRows,
    redyeInRows,
    recordRows,
    workerRows,
    colorRows,
  ] = await Promise.all([
    db
      .select({
        lotId: jobWorkLotOrders.lotId,
        orderId: jobWorkLotOrders.orderId,
        orderLineId: jobWorkLotOrders.orderLineId,
        cones: jobWorkLotOrders.cones,
        position: jobWorkLotOrders.position,
        orderNumber: orders.number,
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
    db
      .select({
        sourceLotId: jobWorkRedyes.sourceLotId,
        targetLotId: jobWorkRedyes.targetLotId,
        cones: jobWorkRedyes.cones,
      })
      .from(jobWorkRedyes)
      .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
      .where(
        and(
          inArray(jobWorkRedyes.sourceLotId, lotIds),
          isNull(jobWorkLots.deletedAt),
        ),
      ),
    db
      .select({
        sourceLotId: jobWorkRedyes.sourceLotId,
        targetLotId: jobWorkRedyes.targetLotId,
        cones: jobWorkRedyes.cones,
        sourceLotNo: jobWorkLots.lotNo,
      })
      .from(jobWorkRedyes)
      .leftJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.sourceLotId))
      .where(inArray(jobWorkRedyes.targetLotId, lotIds)),
    db
      .select({
        id: operationRecords.id,
        challanNo: sql<
          string | null
        >`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`,
        makeChallan: sql<number>`coalesce(cast(json_extract(${operationRecords.data}, '$.makeChallan') as signed), 1)`,
      })
      .from(operationRecords)
      .where(
        and(
          inArray(operationRecords.id, recordIds),
          eq(operationRecords.companyId, companyId),
        ),
      ),
    db
      .select({ id: parties.id, name: parties.name })
      .from(parties)
      .where(inArray(parties.id, workerIds)),
    colorIds.length
      ? db
          .select({ id: colors.id, name: colors.name })
          .from(colors)
          .where(inArray(colors.id, colorIds))
      : Promise.resolve<{ id: string; name: string }[]>([]),
  ]);

  const allocsByLot = new Map<string, JobWorkLotStateRecord["allocations"]>();
  for (const row of allocRows) {
    const list = allocsByLot.get(row.lotId) ?? [];
    list.push({
      orderId: row.orderId,
      orderLineId: row.orderLineId,
      orderNo: row.orderNumber ? formatOrderNumber(row.orderNumber) : "",
      partyName: row.partyName ?? "",
      cones: row.cones,
    });
    allocsByLot.set(row.lotId, list);
  }

  const returnsByLot = new Map<string, ReturnRow[]>();
  for (const row of returnRows) {
    const list = returnsByLot.get(row.lotId) ?? [];
    list.push(row);
    returnsByLot.set(row.lotId, list);
  }

  const redyedOutByLot = new Map<string, number>();
  for (const row of redyeOutRows) {
    redyedOutByLot.set(
      row.sourceLotId,
      (redyedOutByLot.get(row.sourceLotId) ?? 0) + row.cones,
    );
  }

  const redyeInByLot = new Map<string, JobWorkLotStateRecord["redyeOf"]>();
  for (const row of redyeInRows) {
    const list = redyeInByLot.get(row.targetLotId) ?? [];
    list.push({
      lotId: row.sourceLotId,
      lotNo: row.sourceLotNo ?? "",
      cones: row.cones,
    });
    redyeInByLot.set(row.targetLotId, list);
  }

  const recordMap = new Map(recordRows.map((row) => [row.id, row]));
  const workerMap = new Map(workerRows.map((row) => [row.id, row.name]));
  const colorMap = new Map(colorRows.map((row) => [row.id, row.name]));

  return lots.map((lot) => {
    const lotReturns = returnsByLot.get(lot.id) ?? [];
    const redyedFromCones = redyedOutByLot.get(lot.id) ?? 0;
    const computed = computeLotState(
      {
        sentCones: lot.sentCones,
        sentKg: lot.sentKg,
        closedAt: lot.closedAt,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
        rejectsRemovedCones: lot.rejectsRemovedCones,
      },
      lotReturns,
      redyedFromCones,
    );
    const rec = recordMap.get(lot.recordId);
    const challanNo =
      rec?.challanNo && rec.challanNo !== "null" ? rec.challanNo : null;
    const makeChallan = rec ? Number(rec.makeChallan) !== 0 : true;
    const colorLabel = lot.colorId ? (colorMap.get(lot.colorId) ?? "") : "";
    const out: JobWorkLotStateRecord = {
      id: lot.id,
      recordId: lot.recordId,
      challanNo,
      makeChallan,
      position: lot.position,
      lotNo: lot.lotNo,
      denier: lot.denier,
      colorId: lot.colorId,
      colorLabel,
      jobWorkerId: lot.jobWorkerId,
      jobWorkerName: workerMap.get(lot.jobWorkerId) ?? "",
      date: lot.date,
      sentCones: lot.sentCones,
      sentKg: lot.sentKg,
      isRedye: lot.isRedye !== 0,
      closedAt: lot.closedAt,
      lostCones: lot.lostCones,
      lostKg: lot.lostKg,
      rejectsRemovedCones: lot.rejectsRemovedCones,
      state: computed.state,
      counted: computed.counted,
      hasReturn: computed.hasReturn,
      returnedCones: computed.returnedCones,
      returnedKg: computed.returnedKg,
      goodCones: computed.goodCones,
      goodKg: computed.goodKg,
      rejectedCones: computed.rejectedCones,
      rejectedKg: computed.rejectedKg,
      pendingCones: computed.pendingCones,
      pendingKg: computed.pendingKg,
      availableRejectsCones: computed.availableRejectsCones,
      weightDiffKg: computed.weightDiffKg,
      redyedFromCones,
      allocations: allocsByLot.get(lot.id) ?? [],
      redyeOf: redyeInByLot.get(lot.id) ?? [],
    };
    if (options.includeReturns) {
      out.returns = lotReturns.map((ret) => ({
        id: ret.id,
        lotId: ret.lotId,
        date: ret.date,
        cones: ret.cones,
        kg: ret.kg,
        rejectedCones: ret.rejectedCones,
        rejectedKg: ret.rejectedKg,
        note: ret.note,
        createdBy: ret.createdBy,
        createdAt: ret.createdAt,
      }));
    }
    return out;
  });
}

async function hydrateLotStatesSequential(
  tx: Transaction,
  companyId: string,
  lots: readonly LotRow[],
  options: { includeReturns?: boolean } = {},
): Promise<JobWorkLotStateRecord[]> {
  if (!lots.length) return [];
  const lotIds = lots.map((lot) => lot.id);
  const recordIds = [...new Set(lots.map((lot) => lot.recordId))];
  const workerIds = [...new Set(lots.map((lot) => lot.jobWorkerId))];
  const colorIds = [
    ...new Set(lots.flatMap((lot) => (lot.colorId ? [lot.colorId] : []))),
  ];

  const allocRows = await tx
    .select({
      lotId: jobWorkLotOrders.lotId,
      orderId: jobWorkLotOrders.orderId,
      orderLineId: jobWorkLotOrders.orderLineId,
      cones: jobWorkLotOrders.cones,
      position: jobWorkLotOrders.position,
      orderNumber: orders.number,
      partyName: parties.name,
    })
    .from(jobWorkLotOrders)
    .leftJoin(orders, eq(orders.id, jobWorkLotOrders.orderId))
    .leftJoin(parties, eq(parties.id, orders.partyId))
    .where(inArray(jobWorkLotOrders.lotId, lotIds))
    .orderBy(asc(jobWorkLotOrders.position));
  const returnRows = await tx
    .select()
    .from(jobWorkReturns)
    .where(inArray(jobWorkReturns.lotId, lotIds))
    .orderBy(asc(jobWorkReturns.date), asc(jobWorkReturns.id));
  const redyeOutRows = await tx
    .select({
      sourceLotId: jobWorkRedyes.sourceLotId,
      cones: jobWorkRedyes.cones,
    })
    .from(jobWorkRedyes)
    .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
    .where(
      and(
        inArray(jobWorkRedyes.sourceLotId, lotIds),
        isNull(jobWorkLots.deletedAt),
      ),
    );
  const redyeInRows = await tx
    .select({
      sourceLotId: jobWorkRedyes.sourceLotId,
      targetLotId: jobWorkRedyes.targetLotId,
      cones: jobWorkRedyes.cones,
      sourceLotNo: jobWorkLots.lotNo,
    })
    .from(jobWorkRedyes)
    .leftJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.sourceLotId))
    .where(inArray(jobWorkRedyes.targetLotId, lotIds));
  const recordRows = await tx
    .select({
      id: operationRecords.id,
      challanNo: sql<
        string | null
      >`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`,
      makeChallan: sql<number>`coalesce(cast(json_extract(${operationRecords.data}, '$.makeChallan') as signed), 1)`,
    })
    .from(operationRecords)
    .where(
      and(
        inArray(operationRecords.id, recordIds),
        eq(operationRecords.companyId, companyId),
      ),
    );
  const workerRows = await tx
    .select({ id: parties.id, name: parties.name })
    .from(parties)
    .where(inArray(parties.id, workerIds));
  const colorRows = colorIds.length
    ? await tx
        .select({ id: colors.id, name: colors.name })
        .from(colors)
        .where(inArray(colors.id, colorIds))
    : [];

  const allocsByLot = new Map<string, JobWorkLotStateRecord["allocations"]>();
  for (const row of allocRows) {
    const list = allocsByLot.get(row.lotId) ?? [];
    list.push({
      orderId: row.orderId,
      orderLineId: row.orderLineId,
      orderNo: row.orderNumber ? formatOrderNumber(row.orderNumber) : "",
      partyName: row.partyName ?? "",
      cones: row.cones,
    });
    allocsByLot.set(row.lotId, list);
  }
  const returnsByLot = new Map<string, ReturnRow[]>();
  for (const row of returnRows) {
    const list = returnsByLot.get(row.lotId) ?? [];
    list.push(row);
    returnsByLot.set(row.lotId, list);
  }
  const redyedOutByLot = new Map<string, number>();
  for (const row of redyeOutRows) {
    redyedOutByLot.set(
      row.sourceLotId,
      (redyedOutByLot.get(row.sourceLotId) ?? 0) + row.cones,
    );
  }
  const redyeInByLot = new Map<string, JobWorkLotStateRecord["redyeOf"]>();
  for (const row of redyeInRows) {
    const list = redyeInByLot.get(row.targetLotId) ?? [];
    list.push({
      lotId: row.sourceLotId,
      lotNo: row.sourceLotNo ?? "",
      cones: row.cones,
    });
    redyeInByLot.set(row.targetLotId, list);
  }
  const recordMap = new Map(recordRows.map((row) => [row.id, row]));
  const workerMap = new Map(workerRows.map((row) => [row.id, row.name]));
  const colorMap = new Map(colorRows.map((row) => [row.id, row.name]));

  return lots.map((lot) => {
    const lotReturns = returnsByLot.get(lot.id) ?? [];
    const redyedFromCones = redyedOutByLot.get(lot.id) ?? 0;
    const computed = computeLotState(
      {
        sentCones: lot.sentCones,
        sentKg: lot.sentKg,
        closedAt: lot.closedAt,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
        rejectsRemovedCones: lot.rejectsRemovedCones,
      },
      lotReturns,
      redyedFromCones,
    );
    const rec = recordMap.get(lot.recordId);
    const challanNo =
      rec?.challanNo && rec.challanNo !== "null" ? rec.challanNo : null;
    const makeChallan = rec ? Number(rec.makeChallan) !== 0 : true;
    const colorLabel = lot.colorId ? (colorMap.get(lot.colorId) ?? "") : "";
    const out: JobWorkLotStateRecord = {
      id: lot.id,
      recordId: lot.recordId,
      challanNo,
      makeChallan,
      position: lot.position,
      lotNo: lot.lotNo,
      denier: lot.denier,
      colorId: lot.colorId,
      colorLabel,
      jobWorkerId: lot.jobWorkerId,
      jobWorkerName: workerMap.get(lot.jobWorkerId) ?? "",
      date: lot.date,
      sentCones: lot.sentCones,
      sentKg: lot.sentKg,
      isRedye: lot.isRedye !== 0,
      closedAt: lot.closedAt,
      lostCones: lot.lostCones,
      lostKg: lot.lostKg,
      rejectsRemovedCones: lot.rejectsRemovedCones,
      state: computed.state,
      counted: computed.counted,
      hasReturn: computed.hasReturn,
      returnedCones: computed.returnedCones,
      returnedKg: computed.returnedKg,
      goodCones: computed.goodCones,
      goodKg: computed.goodKg,
      rejectedCones: computed.rejectedCones,
      rejectedKg: computed.rejectedKg,
      pendingCones: computed.pendingCones,
      pendingKg: computed.pendingKg,
      availableRejectsCones: computed.availableRejectsCones,
      weightDiffKg: computed.weightDiffKg,
      redyedFromCones,
      allocations: allocsByLot.get(lot.id) ?? [],
      redyeOf: redyeInByLot.get(lot.id) ?? [],
    };
    if (options.includeReturns) {
      out.returns = lotReturns.map((ret) => ({
        id: ret.id,
        lotId: ret.lotId,
        date: ret.date,
        cones: ret.cones,
        kg: ret.kg,
        rejectedCones: ret.rejectedCones,
        rejectedKg: ret.rejectedKg,
        note: ret.note,
        createdBy: ret.createdBy,
        createdAt: ret.createdAt,
      }));
    }
    return out;
  });
}

async function assertLotNosFree(
  tx: Transaction,
  companyId: string,
  lotNos: readonly string[],
  excludeRecordId: string | null,
): Promise<void> {
  if (!lotNos.length) return;
  const lowered = [...new Set(lotNos.map((no) => no.trim().toLowerCase()))];
  const existing = await tx
    .select({
      id: jobWorkLots.id,
      recordId: jobWorkLots.recordId,
      lotNo: jobWorkLots.lotNo,
    })
    .from(jobWorkLots)
    .where(
      and(
        eq(jobWorkLots.companyId, companyId),
        isNull(jobWorkLots.deletedAt),
        inArray(sql`lower(trim(${jobWorkLots.lotNo}))`, lowered),
      ),
    )
    .for("update");
  for (const row of existing) {
    if (excludeRecordId && row.recordId === excludeRecordId) continue;
    throw new RegisterError("lot_number_taken", 409);
  }
}

async function assertRedyeSourcesAvailable(
  tx: Transaction,
  companyId: string,
  targetLotId: string | null,
  redyeOf: readonly { lotId: string; cones: number }[],
): Promise<Map<string, string>> {
  if (!redyeOf.length) return new Map();
  const bySource = new Map<string, number>();
  for (const ref of redyeOf) {
    bySource.set(ref.lotId, (bySource.get(ref.lotId) ?? 0) + ref.cones);
  }
  const sourceIds = [...bySource.keys()].sort();
  const sources = await tx
    .select()
    .from(jobWorkLots)
    .where(
      and(
        inArray(jobWorkLots.id, sourceIds),
        eq(jobWorkLots.companyId, companyId),
        isNull(jobWorkLots.deletedAt),
      ),
    )
    .orderBy(asc(jobWorkLots.id))
    .for("update");
  if (sources.length !== sourceIds.length) {
    throw new RegisterError("rejects_changed", 409);
  }
  const returnRows = await tx
    .select({
      lotId: jobWorkReturns.lotId,
      rejectedCones: jobWorkReturns.rejectedCones,
    })
    .from(jobWorkReturns)
    .where(inArray(jobWorkReturns.lotId, sourceIds));
  const rejectedByLot = new Map<string, number>();
  for (const row of returnRows) {
    rejectedByLot.set(
      row.lotId,
      (rejectedByLot.get(row.lotId) ?? 0) + row.rejectedCones,
    );
  }
  const usedRows = await tx
    .select({
      sourceLotId: jobWorkRedyes.sourceLotId,
      targetLotId: jobWorkRedyes.targetLotId,
      cones: jobWorkRedyes.cones,
    })
    .from(jobWorkRedyes)
    .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
    .where(
      and(
        inArray(jobWorkRedyes.sourceLotId, sourceIds),
        isNull(jobWorkLots.deletedAt),
      ),
    );
  const usedByLot = new Map<string, number>();
  for (const row of usedRows) {
    if (targetLotId && row.targetLotId === targetLotId) continue;
    usedByLot.set(
      row.sourceLotId,
      (usedByLot.get(row.sourceLotId) ?? 0) + row.cones,
    );
  }
  for (const source of sources) {
    const requested = bySource.get(source.id) ?? 0;
    const rejected = rejectedByLot.get(source.id) ?? 0;
    const used = usedByLot.get(source.id) ?? 0;
    const available = Math.max(0, rejected - used - source.rejectsRemovedCones);
    if (requested > available) {
      throw new RegisterError("rejects_changed", 409);
    }
  }
  return new Map(sources.map((row) => [row.id, row.lotNo]));
}

async function loadLotUsage(
  tx: Transaction,
  lotIds: readonly string[],
): Promise<{
  returnedConesByLot: Map<string, number>;
  hasReturnSet: Set<string>;
  redyedSet: Set<string>;
  deliveredSet: Set<string>;
}> {
  if (!lotIds.length) {
    return {
      returnedConesByLot: new Map(),
      hasReturnSet: new Set(),
      redyedSet: new Set(),
      deliveredSet: new Set(),
    };
  }
  const returns = await tx
    .select({ lotId: jobWorkReturns.lotId, cones: jobWorkReturns.cones })
    .from(jobWorkReturns)
    .where(inArray(jobWorkReturns.lotId, [...lotIds]));
  const redyes = await tx
    .select({ sourceLotId: jobWorkRedyes.sourceLotId })
    .from(jobWorkRedyes)
    .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
    .where(
      and(
        inArray(jobWorkRedyes.sourceLotId, [...lotIds]),
        isNull(jobWorkLots.deletedAt),
      ),
    );
  const deliveries = await tx
    .select({ lotId: deliveryLines.lotId })
    .from(deliveryLines)
    .where(
      and(
        inArray(deliveryLines.lotId, [...lotIds]),
        isNull(deliveryLines.deletedAt),
      ),
    );
  const returnedConesByLot = new Map<string, number>();
  const hasReturnSet = new Set<string>();
  for (const row of returns) {
    hasReturnSet.add(row.lotId);
    if (row.cones !== null) {
      returnedConesByLot.set(
        row.lotId,
        (returnedConesByLot.get(row.lotId) ?? 0) + row.cones,
      );
    }
  }
  return {
    returnedConesByLot,
    hasReturnSet,
    redyedSet: new Set(redyes.map((row) => row.sourceLotId)),
    deliveredSet: new Set(
      deliveries.flatMap((row) => (row.lotId ? [row.lotId] : [])),
    ),
  };
}

/** Checks that none of a job work record's lots are in use before deletion. */
export async function assertJobWorkRecordDeletable(
  tx: Transaction,
  recordId: string,
  companyId: string,
): Promise<void> {
  const lots = await tx
    .select({ id: jobWorkLots.id })
    .from(jobWorkLots)
    .where(
      and(
        eq(jobWorkLots.recordId, recordId),
        eq(jobWorkLots.companyId, companyId),
        isNull(jobWorkLots.deletedAt),
      ),
    )
    .for("update");
  if (!lots.length) return;
  const usage = await loadLotUsage(
    tx,
    lots.map((lot) => lot.id),
  );
  for (const lot of lots) {
    if (
      usage.hasReturnSet.has(lot.id) ||
      usage.redyedSet.has(lot.id) ||
      usage.deliveredSet.has(lot.id)
    ) {
      throw new RegisterError("lot_in_use", 409);
    }
  }
}

/** Soft-deletes or restores all lots belonging to a `job_work` record. */
export async function syncJobWorkLotsDeletion(
  tx: Transaction,
  recordId: string,
  companyId: string,
  deletedAt: string | null,
  now: string,
): Promise<void> {
  const lots = await tx
    .select({ id: jobWorkLots.id, lotNo: jobWorkLots.lotNo })
    .from(jobWorkLots)
    .where(
      and(
        eq(jobWorkLots.recordId, recordId),
        eq(jobWorkLots.companyId, companyId),
      ),
    )
    .for("update");
  if (deletedAt === null && lots.length) {
    await assertLotNosFree(
      tx,
      companyId,
      lots.map((lot) => lot.lotNo),
      recordId,
    );
  }
  await tx
    .update(jobWorkLots)
    .set({ deletedAt, updatedAt: now })
    .where(
      and(
        eq(jobWorkLots.recordId, recordId),
        eq(jobWorkLots.companyId, companyId),
      ),
    );
  if (lots.length) {
    const lotIds = lots.map((lot) => lot.id);
    const sourceRedyes = await tx
      .select({ sourceLotId: jobWorkRedyes.sourceLotId })
      .from(jobWorkRedyes)
      .where(inArray(jobWorkRedyes.targetLotId, lotIds));
    await recalculateOrderLineProgressForLots(
      tx,
      companyId,
      [...lotIds, ...sourceRedyes.map((r) => r.sourceLotId)],
      now,
    );
  }
}

/** Creates or updates a `job_work` operation record and its normalized lot tables. */
export function saveJobWorkRecord(
  db: Database,
  auth: Actor,
  input: JobWorkSave,
  id: string | null,
  operation: StockOperationReference,
): Promise<{ id: string }> {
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
      async () => {
        if ((id === null) !== (input.revision === null)) {
          throw new RegisterError("invalid_request", 400);
        }
        const fields = input.fields;
        const companyId = fields.companyId;
        await lockCompany(tx, companyId);

        const draftId = input.draftId ?? null;
        if (draftId && id !== null) {
          throw new RegisterError("invalid_request", 400);
        }
        const draft = draftId
          ? await lockDraftForConversion(tx, companyId, draftId, "job_work")
          : null;

        let previous: JobWorkRecord | null = null;
        let existingLots: LotRow[] = [];
        if (id) {
          const [row] = await tx
            .select()
            .from(operationRecords)
            .where(
              and(
                eq(operationRecords.id, id),
                eq(operationRecords.kind, "job_work"),
                eq(operationRecords.companyId, companyId),
              ),
            )
            .limit(1)
            .for("update");
          if (!row || row.deletedAt) throw new RegisterError("not_found", 404);
          previous = jobWorkRecordSchema.parse(JSON.parse(row.data));
          if (previous.revision !== input.revision) {
            throw new RegisterError("operation_revision_changed", 409);
          }
          existingLots = await tx
            .select()
            .from(jobWorkLots)
            .where(
              and(
                eq(jobWorkLots.recordId, id),
                eq(jobWorkLots.companyId, companyId),
                isNull(jobWorkLots.deletedAt),
              ),
            )
            .for("update");
        }

        const existingById = new Map(existingLots.map((lot) => [lot.id, lot]));
        const allowedDeletedColors = new Set(
          previous
            ? previous.lots.flatMap((lot) => (lot.colorId ? [lot.colorId] : []))
            : [],
        );
        const colorNameMap = await validateColorIds(
          tx,
          fields.lots.map((lot) => lot.colorId),
          allowedDeletedColors,
        );
        const jobWorkerName = await validateJobWorker(tx, fields.jobWorkerId, {
          allowDeleted: previous?.jobWorkerId === fields.jobWorkerId,
        });
        const location = await validateDeliveryLocation(
          tx,
          fields.jobWorkerId,
          fields.deliveryLocationId,
          {
            allowMissing:
              previous !== null &&
              previous.jobWorkerId === fields.jobWorkerId &&
              fields.deliveryLocationId !== null &&
              previous.deliveryLocationId === fields.deliveryLocationId,
            fallbackLabel: previous?.deliveryLocationLabel,
          },
        );

        const recordId = id ?? generateId();
        const now = new Date().toISOString();

        // Determine lot and box numbers inside the transaction under firm lock.
        const savedLots: JobWorkLotRecord[] = [];
        for (const lot of fields.lots) {
          const lotId =
            lot.id && existingById.has(lot.id) ? lot.id : generateId();
          let lotNo = lot.lotNo.trim();
          if (!lotNo) {
            const seq = await takeReservedCounter(
              tx,
              companyId,
              LOT_COUNTER,
              1,
            );
            lotNo = String(seq);
          } else {
            await bumpReservedCounterPast(tx, companyId, LOT_COUNTER, lotNo);
          }
          const boxes = [];
          for (const box of lot.boxes) {
            let boxNo = box.boxNo.trim();
            if (!boxNo) {
              const seq = await takeReservedCounter(
                tx,
                companyId,
                JW_BOX_COUNTER,
                1,
              );
              boxNo = String(seq);
            } else {
              await bumpReservedCounterPast(
                tx,
                companyId,
                JW_BOX_COUNTER,
                boxNo,
              );
            }
            boxes.push({ ...box, boxNo });
          }
          const resolvedAllocs = await resolveAllocations(
            tx,
            companyId,
            lot.allocations,
          );
          const { sentCones, sentKg } = computeLotTotals(boxes);
          const colorLabel = lot.colorId
            ? lot.colorLabel.trim() || colorNameMap.get(lot.colorId) || ""
            : "";
          savedLots.push({
            key: lot.key,
            id: lotId,
            lotNo,
            denier: lot.denier.trim(),
            colorId: lot.colorId,
            colorLabel,
            allocations: resolvedAllocs,
            redyeOf: lot.redyeOf,
            boxes,
            isRedye: lot.redyeOf.length > 0,
            sentCones,
            sentKg,
          });
        }

        // Check lot number uniqueness across the firm's active lots.
        const lotNosInSave = savedLots.map((lot) =>
          lot.lotNo.trim().toLowerCase(),
        );
        if (new Set(lotNosInSave).size !== lotNosInSave.length) {
          throw new RegisterError("lot_number_taken", 409);
        }
        await assertLotNosFree(
          tx,
          companyId,
          savedLots.map((lot) => lot.lotNo),
          previous ? recordId : null,
        );

        // Editing safety: check removed lots and cone reductions on used lots.
        const keptIds = new Set(savedLots.map((lot) => lot.id));
        if (existingLots.length) {
          const usage = await loadLotUsage(
            tx,
            existingLots.map((lot) => lot.id),
          );
          for (const old of existingLots) {
            const inUse =
              usage.hasReturnSet.has(old.id) ||
              usage.redyedSet.has(old.id) ||
              usage.deliveredSet.has(lotIdOf(old));
            if (!keptIds.has(old.id) && inUse) {
              throw new RegisterError("lot_in_use", 409);
            }
          }
          for (const lot of savedLots) {
            const returnedCones = usage.returnedConesByLot.get(lot.id) ?? 0;
            if (
              returnedCones > 0 &&
              lot.sentCones !== null &&
              lot.sentCones < returnedCones
            ) {
              throw new RegisterError("lot_in_use", 409);
            }
          }
        }

        // Check reject availability for every lot that carries `redyeOf`.
        for (const lot of savedLots) {
          if (lot.redyeOf.length) {
            const sourceNos = await assertRedyeSourcesAvailable(
              tx,
              companyId,
              lot.id,
              lot.redyeOf,
            );
            lot.redyeOf = lot.redyeOf.map((ref) => ({
              ...ref,
              lotNo: sourceNos.get(ref.lotId) ?? ref.lotNo,
            }));
          }
        }

        // Challan numbering: only when makeChallan is true.
        let challanNo: string | null = previous?.challanNo ?? null;
        if (!fields.makeChallan) {
          challanNo = null;
        } else if (!challanNo) {
          challanNo = await allocateJobWorkChallanNo(
            tx,
            companyId,
            fields.date,
          );
        }

        const totals = recordTotals(savedLots);
        const record: JobWorkRecord = jobWorkRecordSchema.parse({
          companyId,
          date: fields.date,
          jobWorkerId: fields.jobWorkerId,
          jobWorkerName,
          deliveryLocationId: fields.deliveryLocationId,
          deliveryLocationLabel: location.address,
          remarks: fields.remarks,
          makeChallan: fields.makeChallan,
          id: recordId,
          revision: (previous?.revision ?? 0) + 1,
          updatedAt: now,
          challanNo,
          financialYear:
            previous?.financialYear || financialYearLabel(fields.date),
          reason: input.reason.trim(),
          lots: savedLots,
          ...totals,
        });

        const docValues = {
          date: record.date,
          data: JSON.stringify(record),
          updatedAt: now,
        };
        if (previous) {
          await tx
            .update(operationRecords)
            .set(docValues)
            .where(eq(operationRecords.id, recordId));
        } else {
          await tx.insert(operationRecords).values({
            ...docValues,
            id: recordId,
            companyId,
            kind: "job_work",
          });
        }

        // Capture order lines and re-dye sources touched before replacing rows.
        const touchedLotIds = [
          ...new Set([
            ...existingLots.map((lot) => lot.id),
            ...savedLots.map((lot) => lot.id),
          ]),
        ];
        const prevAllocLineIds = touchedLotIds.length
          ? (
              await tx
                .select({ orderLineId: jobWorkLotOrders.orderLineId })
                .from(jobWorkLotOrders)
                .where(inArray(jobWorkLotOrders.lotId, touchedLotIds))
            ).map((row) => row.orderLineId)
          : [];
        const prevRedyeSourceIds = touchedLotIds.length
          ? (
              await tx
                .select({ sourceLotId: jobWorkRedyes.sourceLotId })
                .from(jobWorkRedyes)
                .where(inArray(jobWorkRedyes.targetLotId, touchedLotIds))
            ).map((row) => row.sourceLotId)
          : [];

        // Sync normalized lot tables inside the same transaction.
        const removedLotIds = existingLots
          .filter((old) => !keptIds.has(old.id))
          .map((old) => old.id);
        if (removedLotIds.length) {
          await tx
            .delete(jobWorkLotOrders)
            .where(inArray(jobWorkLotOrders.lotId, removedLotIds));
          await tx
            .delete(jobWorkRedyes)
            .where(inArray(jobWorkRedyes.targetLotId, removedLotIds));
          await tx
            .delete(jobWorkLots)
            .where(inArray(jobWorkLots.id, removedLotIds));
        }

        const toInsert: (typeof jobWorkLots.$inferInsert)[] = [];
        for (const [position, lot] of savedLots.entries()) {
          const old = existingById.get(lot.id);
          if (old) {
            await tx
              .update(jobWorkLots)
              .set({
                position,
                lotNo: lot.lotNo,
                denier: lot.denier,
                colorId: lot.colorId,
                jobWorkerId: fields.jobWorkerId,
                date: fields.date,
                sentCones: lot.sentCones,
                sentKg: lot.sentKg,
                isRedye: lot.isRedye ? 1 : 0,
                updatedAt: now,
              })
              .where(eq(jobWorkLots.id, lot.id));
          } else {
            toInsert.push({
              id: lot.id,
              recordId,
              companyId,
              position,
              lotNo: lot.lotNo,
              denier: lot.denier,
              colorId: lot.colorId,
              jobWorkerId: fields.jobWorkerId,
              date: fields.date,
              sentCones: lot.sentCones,
              sentKg: lot.sentKg,
              isRedye: lot.isRedye ? 1 : 0,
              closedAt: null,
              lostCones: 0,
              lostKg: 0,
              rejectsRemovedCones: 0,
              updatedAt: now,
              deletedAt: null,
            });
          }
        }
        if (toInsert.length) {
          await tx.insert(jobWorkLots).values(toInsert);
        }

        const savedLotIds = savedLots.map((lot) => lot.id);
        await tx
          .delete(jobWorkLotOrders)
          .where(inArray(jobWorkLotOrders.lotId, savedLotIds));
        await tx
          .delete(jobWorkRedyes)
          .where(inArray(jobWorkRedyes.targetLotId, savedLotIds));

        const allocInserts: (typeof jobWorkLotOrders.$inferInsert)[] = [];
        const redyeInserts: (typeof jobWorkRedyes.$inferInsert)[] = [];
        for (const lot of savedLots) {
          lot.allocations.forEach((alloc, position) => {
            allocInserts.push({
              lotId: lot.id,
              orderId: alloc.orderId,
              orderLineId: alloc.orderLineId,
              cones: alloc.cones,
              position,
            });
          });
          // Combine duplicate sourceLotId references on the same target lot.
          const mergedRedyes = new Map<string, number>();
          for (const ref of lot.redyeOf) {
            mergedRedyes.set(
              ref.lotId,
              (mergedRedyes.get(ref.lotId) ?? 0) + ref.cones,
            );
          }
          for (const [sourceLotId, cones] of mergedRedyes) {
            redyeInserts.push({ sourceLotId, targetLotId: lot.id, cones });
          }
        }
        if (allocInserts.length) {
          await tx.insert(jobWorkLotOrders).values(allocInserts);
        }
        if (redyeInserts.length) {
          await tx.insert(jobWorkRedyes).values(redyeInserts);
        }

        const affectedSourceLotIds = [
          ...new Set([
            ...prevRedyeSourceIds,
            ...redyeInserts.map((r) => r.sourceLotId),
          ]),
        ];
        const sourceLineIds = affectedSourceLotIds.length
          ? (
              await tx
                .select({ orderLineId: jobWorkLotOrders.orderLineId })
                .from(jobWorkLotOrders)
                .where(inArray(jobWorkLotOrders.lotId, affectedSourceLotIds))
            ).map((row) => row.orderLineId)
          : [];
        const affectedLineIds = [
          ...new Set([
            ...prevAllocLineIds,
            ...allocInserts.map((a) => a.orderLineId),
            ...sourceLineIds,
          ]),
        ];
        if (affectedLineIds.length) {
          await recalculateOrderLineProgress(
            tx,
            companyId,
            affectedLineIds,
            now,
          );
        }

        if (draft) {
          await tx
            .delete(challanDrafts)
            .where(
              and(
                eq(challanDrafts.id, draft.id),
                eq(challanDrafts.companyId, companyId),
              ),
            );
        }
        await recordHistory(tx, historyActor(auth), [
          jobWorkHistory(
            previous ? "edited" : "added",
            { id: recordId, companyId, title: jobWorkTitle(record) },
            previous ? jobWorkChanges(previous, record) : undefined,
          ),
        ]);
        return { id: recordId };
      },
    ),
  );
}

function lotIdOf(row: LotRow): string {
  return row.id;
}

export async function getJobWorkRecordDetail(
  db: Database,
  companyId: string,
  id: string,
): Promise<JobWorkRecordDetail> {
  const [row] = await db
    .select()
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.id, id),
        eq(operationRecords.kind, "job_work"),
        eq(operationRecords.companyId, companyId),
        isNull(operationRecords.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw new RegisterError("not_found", 404);
  const record = jobWorkRecordSchema.parse(JSON.parse(row.data));
  const lots = await db
    .select()
    .from(jobWorkLots)
    .where(
      and(
        eq(jobWorkLots.recordId, id),
        eq(jobWorkLots.companyId, companyId),
        isNull(jobWorkLots.deletedAt),
      ),
    )
    .orderBy(asc(jobWorkLots.position));
  const lotStates = await hydrateLotStates(db, companyId, lots, {
    includeReturns: true,
  });
  return { record, lotStates };
}

/** Lists job work lots with filters and SQL cursor pagination. */
export async function listJobWorkLots(
  db: Database,
  query: Omit<JobWorkLotsQuery, "cursor">,
  scope: string,
  cursor?: JobWorkLotCursor,
): Promise<JobWorkLotsPage> {
  const base = and(
    eq(jobWorkLots.companyId, query.company),
    isNull(jobWorkLots.deletedAt),
    query.ids?.length ? inArray(jobWorkLots.id, query.ids) : undefined,
    query.worker ? eq(jobWorkLots.jobWorkerId, query.worker) : undefined,
    query.orderLine
      ? exists(
          db
            .select({ lotId: jobWorkLotOrders.lotId })
            .from(jobWorkLotOrders)
            .where(
              and(
                eq(jobWorkLotOrders.lotId, jobWorkLots.id),
                eq(jobWorkLotOrders.orderLineId, query.orderLine),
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

  const hasReturnExpr = exists(
    db
      .select({ id: jobWorkReturns.id })
      .from(jobWorkReturns)
      .where(eq(jobWorkReturns.lotId, jobWorkLots.id)),
  );

  const pageSize = query.ids?.length
    ? Math.max(REGISTER_BATCH, query.ids.length)
    : REGISTER_BATCH;
  const [rows, totalRows, stateCounts] = await Promise.all([
    db
      .select()
      .from(jobWorkLots)
      .where(and(base, stateCondition, cursorCondition))
      .orderBy(desc(jobWorkLots.date), desc(jobWorkLots.id))
      .limit(pageSize + 1),
    db
      .select({
        total: sql<number>`count(*)`.mapWith(Number),
        openTotal:
          sql<number>`coalesce(sum(case when ${jobWorkLots.closedAt} is null then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
      })
      .from(jobWorkLots)
      .where(
        and(
          eq(jobWorkLots.companyId, query.company),
          isNull(jobWorkLots.deletedAt),
        ),
      ),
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
      .where(base),
  ]);

  const page = rows.slice(0, pageSize);
  const last = page.at(-1);
  const hydrated = await hydrateLotStates(db, query.company, page, {
    includeReturns: true,
  });
  const counts = stateCounts[0];
  const matchedCount =
    query.state === "out"
      ? (counts?.outCount ?? 0) + (counts?.partialCount ?? 0)
      : query.state === "returned"
        ? (counts?.returnedCount ?? 0)
        : (counts?.count ?? 0);

  return {
    lots: hydrated,
    next:
      last && rows.length > pageSize
        ? { scope, date: last.date, id: last.id }
        : null,
    summary: {
      total: totalRows[0]?.total ?? 0,
      count: matchedCount,
      openTotal: totalRows[0]?.openTotal ?? 0,
      outCount: counts?.outCount ?? 0,
      partialCount: counts?.partialCount ?? 0,
      returnedCount: counts?.returnedCount ?? 0,
    },
  };
}

/** Creates a return on one lot and updates its closed/lost state under lock. */
export async function createJobWorkReturn(
  db: Database,
  auth: Actor,
  companyId: string,
  lotId: string,
  input: Omit<JobWorkReturnCreate, "company">,
): Promise<{ return: JobWorkReturnRecord; lot: JobWorkLotStateRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, companyId);
    const [lot] = await tx
      .select()
      .from(jobWorkLots)
      .where(
        and(
          eq(jobWorkLots.id, lotId),
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!lot) throw new RegisterError("not_found", 404);
    const existingReturns = await tx
      .select()
      .from(jobWorkReturns)
      .where(eq(jobWorkReturns.lotId, lotId))
      .for("update");

    const now = new Date().toISOString();
    const cones = input.cones ?? null;
    const kg = input.kg ?? null;
    const rejectedCones = input.rejectedCones ?? 0;
    const rejectedKg = input.rejectedKg ?? 0;
    const outcome = computeReturnOutcome(
      lot,
      existingReturns,
      { cones, kg, rest: input.rest ?? "pending" },
      now,
    );

    const retRow: typeof jobWorkReturns.$inferInsert = {
      id: generateId(),
      lotId,
      companyId,
      date: input.date,
      cones,
      kg,
      rejectedCones,
      rejectedKg,
      note: input.note ?? "",
      createdBy: auth.userId,
      createdAt: now,
    };
    await tx.insert(jobWorkReturns).values(retRow);
    await tx
      .update(jobWorkLots)
      .set({
        closedAt: outcome.closedAt,
        lostCones: outcome.lostCones,
        lostKg: outcome.lostKg,
        updatedAt: now,
      })
      .where(eq(jobWorkLots.id, lotId));

    await recalculateOrderLineProgressForLots(tx, companyId, [lotId], now);

    const updatedLot: LotRow = {
      ...lot,
      closedAt: outcome.closedAt,
      lostCones: outcome.lostCones,
      lostKg: outcome.lostKg,
      updatedAt: now,
    };
    const [hydrated] = await hydrateLotStatesSequential(
      tx,
      companyId,
      [updatedLot],
      { includeReturns: true },
    );
    if (!hydrated) throw new RegisterError("not_found", 404);
    await recordHistory(tx, historyActor(auth), [
      jobWorkHistory("added", {
        id: retRow.id,
        companyId,
        title: `Return on ${jobWorkLotTitle(hydrated)}`,
      }),
    ]);
    return {
      return: {
        id: retRow.id,
        lotId,
        date: retRow.date,
        cones,
        kg,
        rejectedCones,
        rejectedKg,
        note: retRow.note ?? "",
        createdBy: auth.userId,
        createdAt: now,
      },
      lot: hydrated,
    };
  });
}

/** One-tap return: closes each lot as returned, not counted. */
export async function createBulkJobWorkReturns(
  db: Database,
  auth: Actor,
  companyId: string,
  input: Omit<JobWorkBulkReturn, "company">,
): Promise<{ lots: JobWorkLotStateRecord[] }> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, companyId);
    const uniqueIds = [...new Set(input.lotIds)].sort();
    const lots = await tx
      .select()
      .from(jobWorkLots)
      .where(
        and(
          inArray(jobWorkLots.id, uniqueIds),
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
        ),
      )
      .orderBy(asc(jobWorkLots.id))
      .for("update");
    if (lots.length !== uniqueIds.length) {
      throw new RegisterError("not_found", 404);
    }
    const now = new Date().toISOString();
    const insertRows: (typeof jobWorkReturns.$inferInsert)[] = lots.map(
      (lot) => ({
        id: generateId(),
        lotId: lot.id,
        companyId,
        date: input.date,
        cones: null,
        kg: null,
        rejectedCones: 0,
        rejectedKg: 0,
        note: "",
        createdBy: auth.userId,
        createdAt: now,
      }),
    );
    await tx.insert(jobWorkReturns).values(insertRows);
    await tx
      .update(jobWorkLots)
      .set({ closedAt: now, updatedAt: now })
      .where(inArray(jobWorkLots.id, uniqueIds));
    await recalculateOrderLineProgressForLots(tx, companyId, uniqueIds, now);
    const updatedLots = lots.map((lot) => ({
      ...lot,
      closedAt: now,
      updatedAt: now,
    }));
    const hydrated = await hydrateLotStatesSequential(
      tx,
      companyId,
      updatedLots,
      { includeReturns: true },
    );
    const byLot = new Map(insertRows.map((row) => [row.lotId, row.id]));
    await recordHistory(
      tx,
      historyActor(auth),
      hydrated.map((lot) =>
        jobWorkHistory("added", {
          id: byLot.get(lot.id) ?? lot.id,
          companyId,
          title: `Return on ${jobWorkLotTitle(lot)}`,
        }),
      ),
    );
    return { lots: hydrated };
  });
}

/** Updates one return and recalculates its lot state. */
export async function updateJobWorkReturn(
  db: Database,
  auth: Actor,
  companyId: string,
  returnId: string,
  input: Omit<JobWorkReturnUpdate, "company">,
): Promise<{ return: JobWorkReturnRecord; lot: JobWorkLotStateRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, companyId);
    const [existing] = await tx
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
    if (!existing) throw new RegisterError("not_found", 404);
    const [lot] = await tx
      .select()
      .from(jobWorkLots)
      .where(
        and(
          eq(jobWorkLots.id, existing.lotId),
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!lot) throw new RegisterError("not_found", 404);

    const cones = input.cones ?? null;
    const kg = input.kg ?? null;
    const rejectedCones = input.rejectedCones ?? 0;
    const rejectedKg = input.rejectedKg ?? 0;
    const note = input.note ?? "";
    const now = new Date().toISOString();

    await tx
      .update(jobWorkReturns)
      .set({ date: input.date, cones, kg, rejectedCones, rejectedKg, note })
      .where(eq(jobWorkReturns.id, returnId));

    const allReturns = await tx
      .select()
      .from(jobWorkReturns)
      .where(eq(jobWorkReturns.lotId, lot.id));
    const nextState = recalculateLotAfterReturnChange(
      lot,
      allReturns,
      now,
      input.rest,
    );
    await tx
      .update(jobWorkLots)
      .set({
        closedAt: nextState.closedAt,
        lostCones: nextState.lostCones,
        lostKg: nextState.lostKg,
        updatedAt: now,
      })
      .where(eq(jobWorkLots.id, lot.id));

    await recalculateOrderLineProgressForLots(tx, companyId, [lot.id], now);

    const updatedLot: LotRow = {
      ...lot,
      closedAt: nextState.closedAt,
      lostCones: nextState.lostCones,
      lostKg: nextState.lostKg,
      updatedAt: now,
    };
    const [hydrated] = await hydrateLotStatesSequential(
      tx,
      companyId,
      [updatedLot],
      { includeReturns: true },
    );
    if (!hydrated) throw new RegisterError("not_found", 404);
    await recordHistory(tx, historyActor(auth), [
      jobWorkHistory(
        "edited",
        {
          id: existing.id,
          companyId,
          title: `Return on ${jobWorkLotTitle(hydrated)}`,
        },
        [
          ...returnChanges(existing, {
            date: input.date,
            cones,
            kg,
            rejectedCones,
            rejectedKg,
            note,
          }),
          ...lotStateChanges(lot, updatedLot),
        ],
      ),
    ]);
    return {
      return: {
        id: existing.id,
        lotId: existing.lotId,
        date: input.date,
        cones,
        kg,
        rejectedCones,
        rejectedKg,
        note,
        createdBy: existing.createdBy,
        createdAt: existing.createdAt,
      },
      lot: hydrated,
    };
  });
}

/** Deletes (undoes) one return and recalculates its lot state. */
export async function deleteJobWorkReturn(
  db: Database,
  auth: Actor,
  companyId: string,
  returnId: string,
): Promise<{ lot: JobWorkLotStateRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, companyId);
    const [existing] = await tx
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
    if (!existing) throw new RegisterError("not_found", 404);
    const [lot] = await tx
      .select()
      .from(jobWorkLots)
      .where(
        and(
          eq(jobWorkLots.id, existing.lotId),
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!lot) throw new RegisterError("not_found", 404);

    await tx.delete(jobWorkReturns).where(eq(jobWorkReturns.id, returnId));
    const remaining = await tx
      .select()
      .from(jobWorkReturns)
      .where(eq(jobWorkReturns.lotId, lot.id));
    const now = new Date().toISOString();
    const nextState = recalculateLotAfterReturnChange(lot, remaining, now);
    await tx
      .update(jobWorkLots)
      .set({
        closedAt: nextState.closedAt,
        lostCones: nextState.lostCones,
        lostKg: nextState.lostKg,
        updatedAt: now,
      })
      .where(eq(jobWorkLots.id, lot.id));

    await recalculateOrderLineProgressForLots(tx, companyId, [lot.id], now);

    const updatedLot: LotRow = {
      ...lot,
      closedAt: nextState.closedAt,
      lostCones: nextState.lostCones,
      lostKg: nextState.lostKg,
      updatedAt: now,
    };
    const [hydrated] = await hydrateLotStatesSequential(
      tx,
      companyId,
      [updatedLot],
      { includeReturns: true },
    );
    if (!hydrated) throw new RegisterError("not_found", 404);
    await recordHistory(tx, historyActor(auth), [
      jobWorkHistory("deleted", {
        id: existing.id,
        companyId,
        title: `Return on ${jobWorkLotTitle(hydrated)}`,
      }),
    ]);
    return { lot: hydrated };
  });
}

/** Reopens a closed lot. */
export async function reopenJobWorkLot(
  db: Database,
  auth: Actor,
  companyId: string,
  lotId: string,
): Promise<{ lot: JobWorkLotStateRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, companyId);
    const [lot] = await tx
      .select()
      .from(jobWorkLots)
      .where(
        and(
          eq(jobWorkLots.id, lotId),
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!lot) throw new RegisterError("not_found", 404);
    const now = new Date().toISOString();
    await tx
      .update(jobWorkLots)
      .set({ closedAt: null, lostCones: 0, lostKg: 0, updatedAt: now })
      .where(eq(jobWorkLots.id, lotId));
    await recalculateOrderLineProgressForLots(tx, companyId, [lotId], now);
    const [hydrated] = await hydrateLotStatesSequential(
      tx,
      companyId,
      [{ ...lot, closedAt: null, lostCones: 0, lostKg: 0, updatedAt: now }],
      { includeReturns: true },
    );
    if (!hydrated) throw new RegisterError("not_found", 404);
    await recordHistory(tx, historyActor(auth), [
      jobWorkHistory(
        "edited",
        { id: lotId, companyId, title: jobWorkLotTitle(hydrated) },
        lotStateChanges(lot, { closedAt: null, lostCones: 0, lostKg: 0 }),
      ),
    ]);
    return { lot: hydrated };
  });
}

/** Sets a lot's color later and/or assigns it to order rows. */
export async function assignJobWorkLot(
  db: Database,
  auth: Actor,
  companyId: string,
  lotId: string,
  input: Omit<JobWorkLotAssign, "company">,
): Promise<{ lot: JobWorkLotStateRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, companyId);
    const [lot] = await tx
      .select()
      .from(jobWorkLots)
      .where(
        and(
          eq(jobWorkLots.id, lotId),
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!lot) throw new RegisterError("not_found", 404);
    const now = new Date().toISOString();
    let nextColorId = lot.colorId;
    if (input.colorId !== undefined) {
      if (input.colorId !== null) {
        await validateColorIds(tx, [input.colorId]);
      }
      nextColorId = input.colorId;
      await tx
        .update(jobWorkLots)
        .set({ colorId: nextColorId, updatedAt: now })
        .where(eq(jobWorkLots.id, lotId));
    }
    let resolvedAllocs:
      | {
          orderId: string;
          orderLineId: string;
          orderNo: string;
          partyName: string;
          cones: number | null;
        }[]
      | undefined;
    if (input.allocations !== undefined) {
      const prevAllocRows = await tx
        .select({ orderLineId: jobWorkLotOrders.orderLineId })
        .from(jobWorkLotOrders)
        .where(eq(jobWorkLotOrders.lotId, lotId));
      resolvedAllocs = await resolveAllocations(
        tx,
        companyId,
        input.allocations,
      );
      await tx
        .delete(jobWorkLotOrders)
        .where(eq(jobWorkLotOrders.lotId, lotId));
      if (resolvedAllocs.length) {
        await tx.insert(jobWorkLotOrders).values(
          resolvedAllocs.map((alloc, position) => ({
            lotId,
            orderId: alloc.orderId,
            orderLineId: alloc.orderLineId,
            cones: alloc.cones,
            position,
          })),
        );
      }
      await tx
        .update(jobWorkLots)
        .set({ updatedAt: now })
        .where(eq(jobWorkLots.id, lotId));
      await recalculateOrderLineProgress(
        tx,
        companyId,
        [
          ...prevAllocRows.map((row) => row.orderLineId),
          ...resolvedAllocs.map((alloc) => alloc.orderLineId),
        ],
        now,
      );
    }
    // Keep the parent operation record JSON in sync for print and edit views.
    // Its old values are also what History compares against.
    let changes: HistoryRecord["changes"] = [];
    const [recRow] = await tx
      .select()
      .from(operationRecords)
      .where(eq(operationRecords.id, lot.recordId))
      .limit(1)
      .for("update");
    if (recRow) {
      const parsed = jobWorkRecordSchema.safeParse(JSON.parse(recRow.data));
      if (parsed.success) {
        const colorName = nextColorId
          ? ((
              await tx
                .select({ name: colors.name })
                .from(colors)
                .where(eq(colors.id, nextColorId))
                .limit(1)
            )[0]?.name ?? "")
          : "";
        const nextRecord: JobWorkRecord = {
          ...parsed.data,
          revision: parsed.data.revision + 1,
          updatedAt: now,
          lots: parsed.data.lots.map((item) =>
            item.id === lotId
              ? {
                  ...item,
                  colorId:
                    input.colorId !== undefined ? nextColorId : item.colorId,
                  colorLabel:
                    input.colorId !== undefined ? colorName : item.colorLabel,
                  allocations: resolvedAllocs ?? item.allocations,
                }
              : item,
          ),
        };
        changes = jobWorkChanges(parsed.data, nextRecord);
        await tx
          .update(operationRecords)
          .set({ data: JSON.stringify(nextRecord), updatedAt: now })
          .where(eq(operationRecords.id, lot.recordId));
      }
    }
    const [hydrated] = await hydrateLotStatesSequential(
      tx,
      companyId,
      [{ ...lot, colorId: nextColorId, updatedAt: now }],
      { includeReturns: true },
    );
    if (!hydrated) throw new RegisterError("not_found", 404);
    await recordHistory(tx, historyActor(auth), [
      jobWorkHistory(
        "edited",
        { id: lotId, companyId, title: jobWorkLotTitle(hydrated) },
        changes,
      ),
    ]);
    return { lot: hydrated };
  });
}

/** Lists lots with available rejected cones. */
export async function listJobWorkRejects(
  db: Database,
  companyId: string,
): Promise<{ rejects: JobWorkRejectItem[] }> {
  const lots = await db
    .select()
    .from(jobWorkLots)
    .where(
      and(
        eq(jobWorkLots.companyId, companyId),
        isNull(jobWorkLots.deletedAt),
        exists(
          db
            .select({ id: jobWorkReturns.id })
            .from(jobWorkReturns)
            .where(
              and(
                eq(jobWorkReturns.lotId, jobWorkLots.id),
                sql`${jobWorkReturns.rejectedCones} > 0`,
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(jobWorkLots.date), desc(jobWorkLots.id));
  const hydrated = await hydrateLotStates(db, companyId, lots);
  const rejects: JobWorkRejectItem[] = hydrated
    .filter((lot) => lot.availableRejectsCones > 0)
    .map((lot) => ({
      lotId: lot.id,
      recordId: lot.recordId,
      lotNo: lot.lotNo,
      date: lot.date,
      jobWorkerId: lot.jobWorkerId,
      jobWorkerName: lot.jobWorkerName,
      denier: lot.denier,
      colorId: lot.colorId,
      colorLabel: lot.colorLabel,
      rejectedCones: lot.rejectedCones,
      rejectedKg: lot.rejectedKg,
      redyedCones: lot.redyedFromCones,
      removedCones: lot.rejectsRemovedCones,
      availableCones: lot.availableRejectsCones,
      allocations: lot.allocations,
    }));
  return { rejects };
}

/** Removes rejects from the list (or puts them back with a negative count). */
export async function removeJobWorkRejects(
  db: Database,
  auth: Actor,
  companyId: string,
  lotId: string,
  input: Omit<JobWorkRejectRemove, "company">,
): Promise<{ lot: JobWorkLotStateRecord }> {
  return businessTransaction(db, auth, async (tx) => {
    await lockCompany(tx, companyId);
    const [lot] = await tx
      .select()
      .from(jobWorkLots)
      .where(
        and(
          eq(jobWorkLots.id, lotId),
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!lot) throw new RegisterError("not_found", 404);
    const returnRows = await tx
      .select({ rejectedCones: jobWorkReturns.rejectedCones })
      .from(jobWorkReturns)
      .where(eq(jobWorkReturns.lotId, lotId));
    const redyeRows = await tx
      .select({ cones: jobWorkRedyes.cones })
      .from(jobWorkRedyes)
      .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
      .where(
        and(
          eq(jobWorkRedyes.sourceLotId, lotId),
          isNull(jobWorkLots.deletedAt),
        ),
      );
    const rejectedTotal = returnRows.reduce(
      (sum, row) => sum + row.rejectedCones,
      0,
    );
    const redyedTotal = redyeRows.reduce((sum, row) => sum + row.cones, 0);
    const nextRemoved = lot.rejectsRemovedCones + input.cones;
    if (nextRemoved < 0) {
      throw new RegisterError("rejects_changed", 409);
    }
    if (input.cones > 0 && nextRemoved > rejectedTotal - redyedTotal) {
      throw new RegisterError("rejects_changed", 409);
    }
    const now = new Date().toISOString();
    await tx
      .update(jobWorkLots)
      .set({ rejectsRemovedCones: nextRemoved, updatedAt: now })
      .where(eq(jobWorkLots.id, lotId));
    await recalculateOrderLineProgressForLots(tx, companyId, [lotId], now);
    const [hydrated] = await hydrateLotStatesSequential(
      tx,
      companyId,
      [{ ...lot, rejectsRemovedCones: nextRemoved, updatedAt: now }],
      { includeReturns: true },
    );
    if (!hydrated) throw new RegisterError("not_found", 404);
    await recordHistory(tx, historyActor(auth), [
      jobWorkHistory(
        "edited",
        { id: lotId, companyId, title: jobWorkLotTitle(hydrated) },
        historyChanges(
          { "Rejects removed": showCount(lot.rejectsRemovedCones) },
          { "Rejects removed": showCount(nextRemoved) },
        ),
      ),
    ]);
    return { lot: hydrated };
  });
}

/** Per-job-worker pending and flow totals. */
export async function listJobWorkWorkers(
  db: Database,
  companyId: string,
): Promise<{ workers: JobWorkWorkerSummary[] }> {
  const lots = await db
    .select()
    .from(jobWorkLots)
    .where(
      and(eq(jobWorkLots.companyId, companyId), isNull(jobWorkLots.deletedAt)),
    );
  const hydrated = await hydrateLotStates(db, companyId, lots);
  const byWorker = new Map<string, JobWorkWorkerSummary>();
  for (const lot of hydrated) {
    let summary = byWorker.get(lot.jobWorkerId);
    if (!summary) {
      summary = {
        jobWorkerId: lot.jobWorkerId,
        jobWorkerName: lot.jobWorkerName,
        sentCones: 0,
        sentKg: 0,
        goodCones: 0,
        goodKg: 0,
        rejectedCones: 0,
        rejectedKg: 0,
        lostCones: 0,
        lostKg: 0,
        pendingCones: 0,
        pendingKg: 0,
        lotsOut: 0,
        conesOutNoOrder: 0,
        uncountedLots: 0,
        oldestOpenDate: null,
      };
      byWorker.set(lot.jobWorkerId, summary);
    }
    summary.sentCones += lot.sentCones ?? 0;
    summary.sentKg = roundKg(summary.sentKg + (lot.sentKg ?? 0));
    summary.goodCones += lot.goodCones ?? 0;
    summary.goodKg = roundKg(summary.goodKg + (lot.goodKg ?? 0));
    summary.rejectedCones += lot.rejectedCones;
    summary.rejectedKg = roundKg(summary.rejectedKg + lot.rejectedKg);
    summary.lostCones += lot.lostCones;
    summary.lostKg = roundKg(summary.lostKg + lot.lostKg);
    summary.pendingCones += lot.pendingCones ?? 0;
    summary.pendingKg = roundKg(summary.pendingKg + (lot.pendingKg ?? 0));
    if (lot.state !== "returned") {
      summary.lotsOut += 1;
      if (lot.allocations.length === 0) {
        summary.conesOutNoOrder += lot.pendingCones ?? 0;
      }
      if (!summary.oldestOpenDate || lot.date < summary.oldestOpenDate) {
        summary.oldestOpenDate = lot.date;
      }
    }
    if (!lot.counted) {
      summary.uncountedLots += 1;
    }
  }
  return {
    workers: [...byWorker.values()].sort((a, b) =>
      a.jobWorkerName.localeCompare(b.jobWorkerName),
    ),
  };
}

/** Computes OrderRowProgress plus weighed sent/returned kg per line. */
async function computeLineProgressAndWeighed(
  db: Db,
  companyId: string,
  lineRows: readonly {
    id: string;
    status: string;
    targetCones: number | null;
    targetKg: number | null;
  }[],
  sequential = false,
): Promise<{
  progressMap: Map<string, OrderRowProgress>;
  weighedByLine: Map<
    string,
    { sentKg: number; returnedKg: number; hasBoth: boolean }
  >;
}> {
  const result = new Map<string, OrderRowProgress>();
  if (!lineRows.length) {
    return { progressMap: result, weighedByLine: new Map() };
  }
  const lineIds = lineRows.map((row) => row.id);

  let linkRows: LotOrderRow[];
  let deliveryRows: {
    orderLineId: string | null;
    cones: number | null;
    netKg: number;
  }[];
  if (sequential) {
    linkRows = await db
      .select()
      .from(jobWorkLotOrders)
      .where(inArray(jobWorkLotOrders.orderLineId, lineIds));
    deliveryRows = await db
      .select({
        orderLineId: deliveryLines.orderLineId,
        cones: deliveryLines.cones,
        netKg: deliveryLines.netKg,
      })
      .from(deliveryLines)
      .where(
        and(
          eq(deliveryLines.companyId, companyId),
          isNull(deliveryLines.deletedAt),
          inArray(deliveryLines.orderLineId, lineIds),
        ),
      );
  } else {
    [linkRows, deliveryRows] = await Promise.all([
      db
        .select()
        .from(jobWorkLotOrders)
        .where(inArray(jobWorkLotOrders.orderLineId, lineIds)),
      db
        .select({
          orderLineId: deliveryLines.orderLineId,
          cones: deliveryLines.cones,
          netKg: deliveryLines.netKg,
        })
        .from(deliveryLines)
        .where(
          and(
            eq(deliveryLines.companyId, companyId),
            isNull(deliveryLines.deletedAt),
            inArray(deliveryLines.orderLineId, lineIds),
          ),
        ),
    ]);
  }

  const lotIds = [...new Set(linkRows.map((row) => row.lotId))];
  let lots: LotRow[] = [];
  let allLotAllocs: LotOrderRow[] = [];
  let returns: ReturnRow[] = [];
  let redyeOutRows: { sourceLotId: string; cones: number }[] = [];
  if (lotIds.length) {
    if (sequential) {
      lots = await db
        .select()
        .from(jobWorkLots)
        .where(
          and(
            inArray(jobWorkLots.id, lotIds),
            eq(jobWorkLots.companyId, companyId),
            isNull(jobWorkLots.deletedAt),
          ),
        );
      allLotAllocs = await db
        .select()
        .from(jobWorkLotOrders)
        .where(inArray(jobWorkLotOrders.lotId, lotIds))
        .orderBy(asc(jobWorkLotOrders.position));
      returns = await db
        .select()
        .from(jobWorkReturns)
        .where(inArray(jobWorkReturns.lotId, lotIds));
      redyeOutRows = await db
        .select({
          sourceLotId: jobWorkRedyes.sourceLotId,
          cones: jobWorkRedyes.cones,
        })
        .from(jobWorkRedyes)
        .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
        .where(
          and(
            inArray(jobWorkRedyes.sourceLotId, lotIds),
            isNull(jobWorkLots.deletedAt),
          ),
        );
    } else {
      [lots, allLotAllocs, returns, redyeOutRows] = await Promise.all([
        db
          .select()
          .from(jobWorkLots)
          .where(
            and(
              inArray(jobWorkLots.id, lotIds),
              eq(jobWorkLots.companyId, companyId),
              isNull(jobWorkLots.deletedAt),
            ),
          ),
        db
          .select()
          .from(jobWorkLotOrders)
          .where(inArray(jobWorkLotOrders.lotId, lotIds))
          .orderBy(asc(jobWorkLotOrders.position)),
        db
          .select()
          .from(jobWorkReturns)
          .where(inArray(jobWorkReturns.lotId, lotIds)),
        db
          .select({
            sourceLotId: jobWorkRedyes.sourceLotId,
            cones: jobWorkRedyes.cones,
          })
          .from(jobWorkRedyes)
          .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
          .where(
            and(
              inArray(jobWorkRedyes.sourceLotId, lotIds),
              isNull(jobWorkLots.deletedAt),
            ),
          ),
      ]);
    }
  }

  const redyedByLot = new Map<string, number>();
  for (const row of redyeOutRows) {
    redyedByLot.set(
      row.sourceLotId,
      (redyedByLot.get(row.sourceLotId) ?? 0) + row.cones,
    );
  }
  const allocsByLot = new Map<string, LotOrderRow[]>();
  for (const row of allLotAllocs) {
    const list = allocsByLot.get(row.lotId) ?? [];
    list.push(row);
    allocsByLot.set(row.lotId, list);
  }
  const returnsByLot = new Map<string, ReturnRow[]>();
  for (const row of returns) {
    const list = returnsByLot.get(row.lotId) ?? [];
    list.push(row);
    returnsByLot.set(row.lotId, list);
  }
  const activeLotById = new Map(lots.map((lot) => [lot.id, lot]));
  const lotsByLine = new Map<string, LotRow[]>();
  for (const link of linkRows) {
    const lot = activeLotById.get(link.lotId);
    if (!lot) continue;
    const list = lotsByLine.get(link.orderLineId) ?? [];
    if (!list.some((item) => item.id === lot.id)) list.push(lot);
    lotsByLine.set(link.orderLineId, list);
  }
  const deliveriesByLine = new Map<
    string,
    { cones: number | null; netKg: number }[]
  >();
  for (const row of deliveryRows) {
    if (!row.orderLineId) continue;
    const list = deliveriesByLine.get(row.orderLineId) ?? [];
    list.push({ cones: row.cones, netKg: row.netKg });
    deliveriesByLine.set(row.orderLineId, list);
  }

  const weighedByLine = new Map<
    string,
    { sentKg: number; returnedKg: number; hasBoth: boolean }
  >();
  for (const line of lineRows) {
    const lineLots = lotsByLine.get(line.id) ?? [];
    let weighedSent = 0;
    let weighedRet = 0;
    let hasBoth = false;
    for (const lot of lineLots) {
      const lotRets = returnsByLot.get(lot.id) ?? [];
      const hasRetKg = lotRets.some((ret) => ret.kg !== null);
      if (lot.sentKg !== null && hasRetKg) {
        hasBoth = true;
        weighedSent += lot.sentKg;
        weighedRet += lotRets.reduce((sum, ret) => sum + (ret.kg ?? 0), 0);
      }
    }
    weighedByLine.set(line.id, {
      sentKg: roundKg(weighedSent),
      returnedKg: roundKg(weighedRet),
      hasBoth,
    });
    const progress = computeOrderRowProgress(line.id, {
      orderedCones: line.targetCones,
      orderedKg: line.targetKg,
      status: line.status,
      lots: lineLots.map((lot) => ({
        id: lot.id,
        sentCones: lot.sentCones,
        sentKg: lot.sentKg,
        isRedye: lot.isRedye !== 0,
        closedAt: lot.closedAt,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
        rejectsRemovedCones: lot.rejectsRemovedCones,
        redyedFromCones: redyedByLot.get(lot.id) ?? 0,
        returns: returnsByLot.get(lot.id) ?? [],
        allocations: (allocsByLot.get(lot.id) ?? []).map((alloc) => ({
          orderId: alloc.orderId,
          orderLineId: alloc.orderLineId,
          cones: alloc.cones,
        })),
      })),
      deliveries: deliveriesByLine.get(line.id) ?? [],
    });
    result.set(line.id, progress);
  }
  return { progressMap: result, weighedByLine };
}

/** Computes OrderRowProgress for a set of order line ids in batched reads. */
export async function computeProgressForLines(
  db: Db,
  companyId: string,
  lineRows: readonly {
    id: string;
    status: string;
    targetCones: number | null;
    targetKg: number | null;
  }[],
  sequential = false,
): Promise<Map<string, OrderRowProgress>> {
  const { progressMap } = await computeLineProgressAndWeighed(
    db,
    companyId,
    lineRows,
    sequential,
  );
  return progressMap;
}

/**
 * Recomputes and persists `order_line_progress` rows inside the caller's
 * transaction (sequential queries for TiDB HTTP safety). Deletes rows for any
 * line that no longer exists or belongs to a deleted order.
 */
export async function recalculateOrderLineProgress(
  tx: Transaction,
  companyId: string,
  lineIds: readonly string[],
  now = new Date().toISOString(),
): Promise<void> {
  const uniqueIds = [...new Set(lineIds.filter(Boolean))];
  if (!uniqueIds.length) return;

  const lines = await tx
    .select({
      id: orderLines.id,
      status: orderLines.status,
      targetCones: orderLines.targetCones,
      targetKg: orderLines.targetKg,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(
      and(
        inArray(orderLines.id, uniqueIds),
        eq(orders.companyId, companyId),
        isNull(orders.deletedAt),
      ),
    );

  const existingIds = new Set(lines.map((line) => line.id));
  const missingIds = uniqueIds.filter((id) => !existingIds.has(id));
  if (missingIds.length) {
    await tx
      .delete(orderLineProgress)
      .where(
        and(
          eq(orderLineProgress.companyId, companyId),
          inArray(orderLineProgress.orderLineId, missingIds),
        ),
      );
  }
  if (!lines.length) return;

  const { progressMap, weighedByLine } = await computeLineProgressAndWeighed(
    tx,
    companyId,
    lines,
    true,
  );
  await tx.delete(orderLineProgress).where(
    and(
      eq(orderLineProgress.companyId, companyId),
      inArray(
        orderLineProgress.orderLineId,
        lines.map((line) => line.id),
      ),
    ),
  );
  const rowsToInsert: (typeof orderLineProgress.$inferInsert)[] = lines.map(
    (line) => {
      const progress =
        progressMap.get(line.id) ??
        emptyProgress(line.targetCones, line.targetKg);
      const weighed = weighedByLine.get(line.id);
      const needs = orderRowNeeds(line.status, progress);
      const stage = computeOrderRowStage(line.status, progress);
      return {
        orderLineId: line.id,
        companyId,
        orderedCones: progress.orderedCones,
        orderedKg: progress.orderedKg,
        sentCones: progress.sentCones,
        sentKg: progress.sentKg,
        toSendCones: progress.toSendCones,
        toSendKg: progress.toSendKg,
        pendingCones: progress.pendingCones,
        pendingKg: progress.pendingKg,
        goodCones: progress.goodCones,
        goodKg: progress.goodKg,
        readyCones: progress.readyCones,
        readyKg: progress.readyKg,
        rejectedCones: progress.rejectedCones,
        rejectedOpenCones: progress.rejectedOpenCones,
        lostCones: progress.lostCones,
        lostKg: progress.lostKg,
        deliveredCones: progress.deliveredCones,
        deliveredKg: progress.deliveredKg,
        weighedSentKg: weighed?.hasBoth ? weighed.sentKg : null,
        weighedReturnedKg: weighed?.hasBoth ? weighed.returnedKg : null,
        counted: progress.counted ? 1 : 0,
        hasReturn: progress.hasReturn ? 1 : 0,
        hasOpenLot: progress.hasOpenLot ? 1 : 0,
        needToSend: needs.toSend ? 1 : 0,
        needAtWorker: needs.atWorker ? 1 : 0,
        needReady: needs.ready ? 1 : 0,
        stage,
        updatedAt: now,
      };
    },
  );
  await tx.insert(orderLineProgress).values(rowsToInsert);
}

async function recalculateOrderLineProgressForLots(
  tx: Transaction,
  companyId: string,
  lotIds: readonly string[],
  now: string,
): Promise<void> {
  const uniqueLotIds = [...new Set(lotIds.filter(Boolean))];
  if (!uniqueLotIds.length) return;
  const links = await tx
    .select({ orderLineId: jobWorkLotOrders.orderLineId })
    .from(jobWorkLotOrders)
    .where(inArray(jobWorkLotOrders.lotId, uniqueLotIds));
  const lineIds = [...new Set(links.map((row) => row.orderLineId))];
  if (lineIds.length) {
    await recalculateOrderLineProgress(tx, companyId, lineIds, now);
  }
}

function emptyProgress(
  orderedCones: number | null,
  orderedKg: number | null,
): OrderRowProgress {
  return {
    orderedCones,
    orderedKg,
    sentCones: 0,
    sentKg: 0,
    toSendCones:
      orderedCones !== null && orderedCones > 0 ? orderedCones : null,
    toSendKg: orderedKg !== null && orderedKg > 0 ? orderedKg : null,
    pendingCones: 0,
    pendingKg: 0,
    goodCones: 0,
    goodKg: 0,
    readyCones: 0,
    readyKg: 0,
    rejectedCones: 0,
    rejectedOpenCones: 0,
    lostCones: 0,
    lostKg: 0,
    deliveredCones: 0,
    deliveredKg: 0,
    counted: true,
    hasReturn: false,
    hasOpenLot: false,
  };
}

/** SQL filter predicate for `needs` backed by `order_line_progress`. */
export function orderRowNeedsSql(need?: OrderRowNeed): SQL {
  const activeStatus = notInArray(orderLines.status, [
    "cancelled",
    "completed",
  ]);
  switch (need) {
    case "cancelled":
      return eq(orderLines.status, "cancelled");
    case "finished":
      return eq(orderLines.status, "completed");
    case "to_send":
      return and(activeStatus, eq(orderLineProgress.needToSend, 1)) as SQL;
    case "at_worker":
      return and(activeStatus, eq(orderLineProgress.needAtWorker, 1)) as SQL;
    case "ready":
      return and(activeStatus, eq(orderLineProgress.needReady, 1)) as SQL;
    default:
      return activeStatus;
  }
}

/**
 * SQL predicate for `OrderRowStage` backed by `order_line_progress`, matching
 * `computeOrderRowStage` precedence (cancelled, finished, ready, at_worker, not_sent).
 */
export function orderRowStageSql(
  _db: Db,
  _companyId: string,
  stage: OrderRowStage,
): SQL {
  const activeStatus = notInArray(orderLines.status, [
    "cancelled",
    "completed",
  ]);
  switch (stage) {
    case "cancelled":
      return eq(orderLines.status, "cancelled");
    case "finished":
      return eq(orderLines.status, "completed");
    case "ready":
      return and(activeStatus, eq(orderLineProgress.needReady, 1)) as SQL;
    case "at_worker":
      return and(
        activeStatus,
        sql`coalesce(${orderLineProgress.needReady}, 0) = 0`,
        eq(orderLineProgress.needAtWorker, 1),
      ) as SQL;
    case "not_sent":
      return and(
        activeStatus,
        sql`coalesce(${orderLineProgress.needReady}, 0) = 0`,
        sql`coalesce(${orderLineProgress.needAtWorker}, 0) = 0`,
      ) as SQL;
  }
}

function progressFromStoredRow(
  row: {
    targetCones: number | null;
    targetKg: number | null;
    pSentCones: number | null;
    pSentKg: number | null;
    pToSendCones: number | null;
    pToSendKg: number | null;
    pPendingCones: number | null;
    pPendingKg: number | null;
    pGoodCones: number | null;
    pGoodKg: number | null;
    pReadyCones: number | null;
    pReadyKg: number | null;
    pRejectedCones: number | null;
    pRejectedOpenCones: number | null;
    pLostCones: number | null;
    pLostKg: number | null;
    pDeliveredCones: number | null;
    pDeliveredKg: number | null;
    pCounted: number | null;
    pHasReturn: number | null;
    pHasOpenLot: number | null;
    pNeedToSend: number | null;
    pNeedAtWorker: number | null;
    pNeedReady: number | null;
  },
  status: string,
): { progress: OrderRowProgress; needs: OrderRowNeeds; stage: OrderRowStage } {
  if (row.pSentCones === null) {
    const progress = emptyProgress(row.targetCones, row.targetKg);
    return {
      progress,
      needs: orderRowNeeds(status, progress),
      stage: computeOrderRowStage(status, progress),
    };
  }
  const progress: OrderRowProgress = {
    orderedCones: row.targetCones,
    orderedKg: row.targetKg,
    sentCones: row.pSentCones,
    sentKg: row.pSentKg ?? 0,
    toSendCones: row.pToSendCones,
    toSendKg: row.pToSendKg,
    pendingCones: row.pPendingCones ?? 0,
    pendingKg: row.pPendingKg ?? 0,
    goodCones: row.pGoodCones ?? 0,
    goodKg: row.pGoodKg ?? 0,
    readyCones: row.pReadyCones,
    readyKg: row.pReadyKg,
    rejectedCones: row.pRejectedCones ?? 0,
    rejectedOpenCones: row.pRejectedOpenCones ?? 0,
    lostCones: row.pLostCones ?? 0,
    lostKg: row.pLostKg ?? 0,
    deliveredCones: row.pDeliveredCones ?? 0,
    deliveredKg: row.pDeliveredKg ?? 0,
    counted: (row.pCounted ?? 1) !== 0,
    hasReturn: (row.pHasReturn ?? 0) !== 0,
    hasOpenLot: (row.pHasOpenLot ?? 0) !== 0,
  };
  return {
    progress,
    needs: orderRowNeeds(status, progress),
    stage: computeOrderRowStage(status, progress),
  };
}

const storedProgressColumns = {
  pSentCones: orderLineProgress.sentCones,
  pSentKg: orderLineProgress.sentKg,
  pToSendCones: orderLineProgress.toSendCones,
  pToSendKg: orderLineProgress.toSendKg,
  pPendingCones: orderLineProgress.pendingCones,
  pPendingKg: orderLineProgress.pendingKg,
  pGoodCones: orderLineProgress.goodCones,
  pGoodKg: orderLineProgress.goodKg,
  pReadyCones: orderLineProgress.readyCones,
  pReadyKg: orderLineProgress.readyKg,
  pRejectedCones: orderLineProgress.rejectedCones,
  pRejectedOpenCones: orderLineProgress.rejectedOpenCones,
  pLostCones: orderLineProgress.lostCones,
  pLostKg: orderLineProgress.lostKg,
  pDeliveredCones: orderLineProgress.deliveredCones,
  pDeliveredKg: orderLineProgress.deliveredKg,
  pWeighedSentKg: orderLineProgress.weighedSentKg,
  pWeighedReturnedKg: orderLineProgress.weighedReturnedKg,
  pCounted: orderLineProgress.counted,
  pHasReturn: orderLineProgress.hasReturn,
  pHasOpenLot: orderLineProgress.hasOpenLot,
  pNeedToSend: orderLineProgress.needToSend,
  pNeedAtWorker: orderLineProgress.needAtWorker,
  pNeedReady: orderLineProgress.needReady,
};

/** Order rows register (`GET /orders/rows`) with SQL stage filtering and paging. */
export async function listOrderRows(
  db: Database,
  query: Omit<OrderRowRegisterQuery, "cursor">,
  scope: string,
  cursor?: OrderRowCursor,
): Promise<OrderRowPage> {
  const workerAlias = parties;
  const partyNameExpr = sql<string>`coalesce((select p.name from parties p where p.id = ${orders.partyId}), 'Unknown party')`;
  const base = and(
    eq(orders.companyId, query.company),
    isNull(orders.deletedAt),
    query.ids?.length ? inArray(orderLines.id, query.ids) : undefined,
    query.party ? eq(orders.partyId, query.party) : undefined,
    query.worker ? eq(orderLines.jobWorkerId, query.worker) : undefined,
    query.denier
      ? sql`lower(${orderLines.denier}) = ${query.denier.trim().toLowerCase()}`
      : undefined,
    query.color ? eq(orderLines.colorId, query.color) : undefined,
    ...registerWords(query.q).map((word) =>
      or(
        containsWord(
          word,
          sql`concat('ord-', ${orders.number})`,
          orderLines.denier,
          colors.name,
          partyNameExpr,
        ),
        exists(
          db
            .select({ id: workerAlias.id })
            .from(workerAlias)
            .where(
              and(
                eq(workerAlias.id, orderLines.jobWorkerId),
                containsWord(word, workerAlias.name),
              ),
            ),
        ),
      ),
    ),
  );

  // When `ids` is supplied without an explicit `needs`, return all asked-for
  // rows (including finished or cancelled).
  const needsFilter = query.needs
    ? orderRowNeedsSql(query.needs)
    : query.ids?.length
      ? undefined
      : orderRowNeedsSql(undefined);
  const rowPageSize = query.ids?.length
    ? Math.max(REGISTER_BATCH, query.ids.length)
    : REGISTER_BATCH;

  const sortCol =
    query.sort === "due"
      ? orders.dueDate
      : query.sort === "party"
        ? sql<string>`lower(${partyNameExpr})`
        : orders.date;
  const nullable = query.sort === "due";
  const tieOrderId = cursor?.orderId;
  const tiePosition = cursor?.position;
  const orderRowTie =
    tieOrderId !== undefined && tiePosition !== undefined
      ? or(
          sql`${orders.id} < ${tieOrderId}`,
          and(
            eq(orders.id, tieOrderId),
            or(
              sql`${orderLines.position} > ${tiePosition}`,
              and(
                eq(orderLines.position, tiePosition),
                sql`${orderLines.id} > ${cursor?.id ?? ""}`,
              ),
            ),
          ),
        )
      : sql`${orderLines.id} < ${cursor?.id ?? ""}`;
  const sameDateTie = orderRowTie;
  const otherDateTie = or(
    sql`${orders.date} < ${cursor?.date ?? ""}`,
    and(eq(orders.date, cursor?.date ?? ""), orderRowTie),
  );
  const cursorPredicate = cursor
    ? registerAfter(
        sortCol,
        query.direction,
        query.sort === "date" ? cursor.date : (cursor.value ?? null),
        query.sort === "date" ? sameDateTie : otherDateTie,
        nullable,
      )
    : undefined;

  const activeSql = notInArray(orderLines.status, ["cancelled", "completed"]);
  const [rows, totalRows, summaryRows] = await Promise.all([
    db
      .select({
        lineId: orderLines.id,
        orderId: orders.id,
        orderNumber: orders.number,
        date: orders.date,
        dueDate: orders.dueDate,
        partyId: orders.partyId,
        partyName: partyNameExpr,
        deliveryLocationId: orders.deliveryLocationId,
        deliveryLocationAddress: orders.deliveryLocationAddress,
        position: orderLines.position,
        denier: orderLines.denier,
        colorId: orderLines.colorId,
        colorName: colors.name,
        jobWorkerId: orderLines.jobWorkerId,
        jobWorkerName: parties.name,
        targetCones: orderLines.targetCones,
        targetKg: orderLines.targetKg,
        status: orderLines.status,
        ...storedProgressColumns,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .leftJoin(
        orderLineProgress,
        eq(orderLineProgress.orderLineId, orderLines.id),
      )
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .leftJoin(parties, eq(parties.id, orderLines.jobWorkerId))
      .where(and(base, needsFilter, cursorPredicate))
      .orderBy(
        ...registerOrder(sortCol, query.direction, nullable),
        ...(query.sort === "date" ? [] : [desc(orders.date)]),
        desc(orders.id),
        asc(orderLines.position),
        asc(orderLines.id),
      )
      .limit(rowPageSize + 1),
    db
      .select({
        total: sql<number>`count(*)`.mapWith(Number),
        openTotal:
          sql<number>`coalesce(sum(case when ${activeSql} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(
        and(eq(orders.companyId, query.company), isNull(orders.deletedAt)),
      ),
    db
      .select({
        activeCount:
          sql<number>`coalesce(sum(case when ${activeSql} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        cancelledCount:
          sql<number>`coalesce(sum(case when ${eq(orderLines.status, "cancelled")} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        finishedCount:
          sql<number>`coalesce(sum(case when ${eq(orderLines.status, "completed")} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        toSendCount:
          sql<number>`coalesce(sum(case when ${and(activeSql, eq(orderLineProgress.needToSend, 1))} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        atWorkerCount:
          sql<number>`coalesce(sum(case when ${and(activeSql, eq(orderLineProgress.needAtWorker, 1))} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        readyCount:
          sql<number>`coalesce(sum(case when ${and(activeSql, eq(orderLineProgress.needReady, 1))} then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .leftJoin(
        orderLineProgress,
        eq(orderLineProgress.orderLineId, orderLines.id),
      )
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .where(base),
  ]);

  const page = rows.slice(0, rowPageSize);
  const last = page.at(-1);

  const items: OrderRowItem[] = page.map((row) => {
    const { progress, needs, stage } = progressFromStoredRow(row, row.status);
    return {
      id: row.lineId,
      orderId: row.orderId,
      orderNumber: row.orderNumber,
      orderNo: formatOrderNumber(row.orderNumber),
      date: row.date,
      dueDate: row.dueDate,
      partyId: row.partyId,
      partyName: row.partyName,
      deliveryLocationId: row.deliveryLocationId,
      deliveryLocationAddress: row.deliveryLocationAddress,
      position: row.position,
      denier: row.denier,
      colorId: row.colorId,
      colorName: row.colorName ?? null,
      jobWorkerId: row.jobWorkerId,
      jobWorkerName: row.jobWorkerName ?? null,
      status: row.status,
      stage,
      needs,
      progress,
    };
  });

  const summary = summaryRows[0];
  const count =
    query.needs === "cancelled"
      ? (summary?.cancelledCount ?? 0)
      : query.needs === "finished"
        ? (summary?.finishedCount ?? 0)
        : query.needs === "to_send"
          ? (summary?.toSendCount ?? 0)
          : query.needs === "at_worker"
            ? (summary?.atWorkerCount ?? 0)
            : query.needs === "ready"
              ? (summary?.readyCount ?? 0)
              : (summary?.activeCount ?? 0);

  return {
    rows: items,
    next:
      last && rows.length > rowPageSize
        ? {
            scope,
            date: last.date,
            id: last.lineId,
            orderId: last.orderId,
            position: last.position,
            ...(query.sort === "date"
              ? {}
              : {
                  value:
                    query.sort === "due"
                      ? last.dueDate
                      : last.partyName.toLowerCase(),
                }),
          }
        : null,
    summary: {
      total: totalRows[0]?.total ?? 0,
      count,
      activeCount: summary?.activeCount ?? 0,
      openTotal: totalRows[0]?.openTotal ?? 0,
      toSendCount: summary?.toSendCount ?? 0,
      atWorkerCount: summary?.atWorkerCount ?? 0,
      readyCount: summary?.readyCount ?? 0,
      finishedCount: summary?.finishedCount ?? 0,
      cancelledCount: summary?.cancelledCount ?? 0,
    },
  };
}

/**
 * Tracker endpoint (`GET /tracker`): `orders` tab (order rows) and `noOrder`
 * tab (job work lots without an order). Cancelled order rows never count in
 * totals. Unknown values remain null.
 */
export async function readTracker(
  db: Database,
  query: Omit<TrackerQuery, "cursor">,
  scope: string,
  cursor?: TrackerCursor,
): Promise<TrackerResponse> {
  const oldestFirst = query.direction === "asc";
  const order = oldestFirst ? asc : desc;
  const after = oldestFirst ? gt : lt;
  if (query.tab === "noOrder") {
    const base = and(
      eq(jobWorkLots.companyId, query.company),
      isNull(jobWorkLots.deletedAt),
      not(
        exists(
          db
            .select({ lotId: jobWorkLotOrders.lotId })
            .from(jobWorkLotOrders)
            .where(eq(jobWorkLotOrders.lotId, jobWorkLots.id)),
        ),
      ),
      query.worker ? eq(jobWorkLots.jobWorkerId, query.worker) : undefined,
      query.denier
        ? sql`lower(${jobWorkLots.denier}) = ${query.denier.trim().toLowerCase()}`
        : undefined,
      query.color ? eq(jobWorkLots.colorId, query.color) : undefined,
      query.first ? gte(jobWorkLots.date, query.first) : undefined,
      query.last ? lte(jobWorkLots.date, query.last) : undefined,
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
    const cursorCond = cursor
      ? or(
          after(jobWorkLots.date, cursor.date),
          and(
            eq(jobWorkLots.date, cursor.date),
            after(jobWorkLots.id, cursor.id),
          ),
        )
      : undefined;
    const retAgg = db
      .select({
        lotId: jobWorkReturns.lotId,
        retCones:
          sql<number>`coalesce(sum(coalesce(${jobWorkReturns.cones}, 0)), 0)`.as(
            "ret_cones",
          ),
        retKg:
          sql<number>`coalesce(sum(coalesce(${jobWorkReturns.kg}, 0)), 0)`.as(
            "ret_kg",
          ),
        rejectedCones:
          sql<number>`coalesce(sum(${jobWorkReturns.rejectedCones}), 0)`.as(
            "rejected_cones",
          ),
        rejectedKg:
          sql<number>`coalesce(sum(${jobWorkReturns.rejectedKg}), 0)`.as(
            "rejected_kg",
          ),
        hasRetCones:
          sql<number>`max(case when ${jobWorkReturns.cones} is not null then 1 else 0 end)`.as(
            "has_ret_cones",
          ),
        hasRetKg:
          sql<number>`max(case when ${jobWorkReturns.kg} is not null then 1 else 0 end)`.as(
            "has_ret_kg",
          ),
      })
      .from(jobWorkReturns)
      .where(eq(jobWorkReturns.companyId, query.company))
      .groupBy(jobWorkReturns.lotId)
      .as("ret_agg");
    const redyeAgg = db
      .select({
        sourceLotId: jobWorkRedyes.sourceLotId,
        redyedCones: sql<number>`coalesce(sum(${jobWorkRedyes.cones}), 0)`.as(
          "redyed_cones",
        ),
      })
      .from(jobWorkRedyes)
      .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkRedyes.targetLotId))
      .where(
        and(
          eq(jobWorkLots.companyId, query.company),
          isNull(jobWorkLots.deletedAt),
        ),
      )
      .groupBy(jobWorkRedyes.sourceLotId)
      .as("redye_agg");

    const [totalsRows, pageLots] = await Promise.all([
      db
        .select({
          count: sql<number>`count(*)`.mapWith(Number),
          sentCones:
            sql<number>`coalesce(sum(case when ${jobWorkLots.isRedye} = 0 then coalesce(${jobWorkLots.sentCones}, 0) else 0 end), 0)`.mapWith(
              Number,
            ),
          sentKg:
            sql<number>`round(coalesce(sum(case when ${jobWorkLots.isRedye} = 0 then coalesce(${jobWorkLots.sentKg}, 0) else 0 end), 0), 3)`.mapWith(
              Number,
            ),
          goodCones:
            sql<number>`coalesce(sum(case when coalesce(${retAgg.hasRetCones}, 0) = 1 then greatest(0, coalesce(${retAgg.retCones}, 0) - coalesce(${retAgg.rejectedCones}, 0)) else 0 end), 0)`.mapWith(
              Number,
            ),
          goodKg:
            sql<number>`round(coalesce(sum(case when coalesce(${retAgg.hasRetKg}, 0) = 1 then greatest(0, coalesce(${retAgg.retKg}, 0) - coalesce(${retAgg.rejectedKg}, 0)) else 0 end), 0), 3)`.mapWith(
              Number,
            ),
          rejectedCones:
            sql<number>`coalesce(sum(coalesce(${retAgg.rejectedCones}, 0)), 0)`.mapWith(
              Number,
            ),
          rejectedOpenCones:
            sql<number>`coalesce(sum(greatest(0, coalesce(${retAgg.rejectedCones}, 0) - coalesce(${redyeAgg.redyedCones}, 0) - ${jobWorkLots.rejectsRemovedCones})), 0)`.mapWith(
              Number,
            ),
          lostCones:
            sql<number>`coalesce(sum(${jobWorkLots.lostCones}), 0)`.mapWith(
              Number,
            ),
          lostKg:
            sql<number>`round(coalesce(sum(${jobWorkLots.lostKg}), 0), 3)`.mapWith(
              Number,
            ),
          weighedSentKg: sql<
            number | null
          >`round(sum(case when ${jobWorkLots.sentKg} is not null and coalesce(${retAgg.hasRetKg}, 0) = 1 then ${jobWorkLots.sentKg} else null end), 3)`.mapWith(
            (v) => (v === null || v === undefined ? null : Number(v)),
          ),
          weighedReturnedKg: sql<
            number | null
          >`round(sum(case when ${jobWorkLots.sentKg} is not null and coalesce(${retAgg.hasRetKg}, 0) = 1 then ${retAgg.retKg} else null end), 3)`.mapWith(
            (v) => (v === null || v === undefined ? null : Number(v)),
          ),
        })
        .from(jobWorkLots)
        .leftJoin(retAgg, eq(retAgg.lotId, jobWorkLots.id))
        .leftJoin(redyeAgg, eq(redyeAgg.sourceLotId, jobWorkLots.id))
        .where(base),
      db
        .select()
        .from(jobWorkLots)
        .where(and(base, cursorCond))
        .orderBy(order(jobWorkLots.date), order(jobWorkLots.id))
        .limit(REGISTER_BATCH + 1),
    ]);
    const pageSlice = pageLots.slice(0, REGISTER_BATCH);
    const last = pageSlice.at(-1);
    const hydratedPage = await hydrateLotStates(db, query.company, pageSlice);
    const deliveryTotals = pageSlice.length
      ? await db
          .select({
            lotId: deliveryLines.lotId,
            cones:
              sql<number>`coalesce(sum(${deliveryLines.cones}), 0)`.mapWith(
                Number,
              ),
            netKg:
              sql<number>`round(coalesce(sum(${deliveryLines.netKg}), 0), 3)`.mapWith(
                Number,
              ),
          })
          .from(deliveryLines)
          .where(
            and(
              eq(deliveryLines.companyId, query.company),
              isNull(deliveryLines.deletedAt),
              inArray(
                deliveryLines.lotId,
                pageSlice.map((lot) => lot.id),
              ),
            ),
          )
          .groupBy(deliveryLines.lotId)
      : [];
    const delByLot = new Map(
      deliveryTotals.flatMap((row) =>
        row.lotId ? [[row.lotId, row] as const] : [],
      ),
    );

    const entries: TrackerEntry[] = hydratedPage.map((lot) => {
      const del = delByLot.get(lot.id);
      const deliveredCones = del?.cones ?? 0;
      const deliveredKg = del?.netKg ?? 0;
      return {
        id: lot.id,
        kind: "no_order_lot",
        date: lot.date,
        refNo: lot.challanNo ?? `Lot ${lot.lotNo}`,
        partyId: null,
        partyName: null,
        jobWorkerId: lot.jobWorkerId,
        jobWorkerName: lot.jobWorkerName,
        denier: lot.denier,
        colorId: lot.colorId,
        colorName: lot.colorId ? lot.colorLabel : null,
        orderId: null,
        lotNo: lot.lotNo,
        orderedCones: null,
        orderedKg: null,
        sentCones: lot.sentCones,
        sentKg: lot.sentKg,
        goodCones: lot.goodCones,
        goodKg: lot.goodKg,
        rejectedCones: lot.rejectedCones,
        rejectedOpenCones: lot.availableRejectsCones,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
        deliveredCones,
        deliveredKg,
        leftCones:
          lot.goodCones !== null
            ? Math.max(0, lot.goodCones - deliveredCones)
            : lot.pendingCones,
        leftKg:
          lot.goodKg !== null
            ? roundKg(Math.max(0, lot.goodKg - deliveredKg))
            : lot.pendingKg,
        weightDiffKg: lot.weightDiffKg,
        counted: lot.counted,
        stage: null,
        needs: null,
      };
    });

    const agg = totalsRows[0];
    const totals: TrackerTotals = {
      orderedCones: 0,
      orderedKg: 0,
      sentCones: agg?.sentCones ?? 0,
      sentKg: roundKg(agg?.sentKg ?? 0),
      goodCones: agg?.goodCones ?? 0,
      goodKg: roundKg(agg?.goodKg ?? 0),
      rejectedCones: agg?.rejectedCones ?? 0,
      rejectedOpenCones: agg?.rejectedOpenCones ?? 0,
      lostCones: agg?.lostCones ?? 0,
      lostKg: roundKg(agg?.lostKg ?? 0),
      deliveredCones: 0,
      deliveredKg: 0,
      leftCones: null,
      leftKg: null,
      weightDiffKg:
        agg && agg.weighedSentKg !== null && agg.weighedReturnedKg !== null
          ? computeWeightDiffKg(agg.weighedSentKg, agg.weighedReturnedKg)
          : null,
    };

    return {
      tab: "noOrder",
      entries,
      next:
        last && pageLots.length > REGISTER_BATCH
          ? { scope, date: last.date, id: last.id }
          : null,
      totals,
      count: agg?.count ?? 0,
    };
  }

  // `orders` tab: one entry per order row.
  const partyNameExpr = sql<string>`coalesce((select p.name from parties p where p.id = ${orders.partyId}), 'Unknown party')`;
  const base = and(
    eq(orders.companyId, query.company),
    isNull(orders.deletedAt),
    query.party ? eq(orders.partyId, query.party) : undefined,
    query.worker ? eq(orderLines.jobWorkerId, query.worker) : undefined,
    query.denier
      ? sql`lower(${orderLines.denier}) = ${query.denier.trim().toLowerCase()}`
      : undefined,
    query.color ? eq(orderLines.colorId, query.color) : undefined,
    query.first ? gte(orders.date, query.first) : undefined,
    query.last ? lte(orders.date, query.last) : undefined,
    ...registerWords(query.q).map((word) =>
      or(
        containsWord(
          word,
          sql`concat('ord-', ${orders.number})`,
          orderLines.denier,
          colors.name,
          partyNameExpr,
        ),
      ),
    ),
  );
  const cursorCond = cursor
    ? or(
        after(orders.date, cursor.date),
        and(eq(orders.date, cursor.date), after(orderLines.id, cursor.id)),
      )
    : undefined;

  const nonCancelledBase = and(base, ne(orderLines.status, "cancelled"));
  const [totalRows, aggRows, pageRows] = await Promise.all([
    db
      .select({
        count: sql<number>`count(*)`.mapWith(Number),
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .where(base),
    db
      .select({
        orderedCones:
          sql<number>`coalesce(sum(${orderLines.targetCones}), 0)`.mapWith(
            Number,
          ),
        orderedKg:
          sql<number>`round(coalesce(sum(${orderLines.targetKg}), 0), 3)`.mapWith(
            Number,
          ),
        sentCones:
          sql<number>`coalesce(sum(${orderLineProgress.sentCones}), 0)`.mapWith(
            Number,
          ),
        sentKg:
          sql<number>`round(coalesce(sum(${orderLineProgress.sentKg}), 0), 3)`.mapWith(
            Number,
          ),
        goodCones:
          sql<number>`coalesce(sum(${orderLineProgress.goodCones}), 0)`.mapWith(
            Number,
          ),
        goodKg:
          sql<number>`round(coalesce(sum(${orderLineProgress.goodKg}), 0), 3)`.mapWith(
            Number,
          ),
        rejectedCones:
          sql<number>`coalesce(sum(${orderLineProgress.rejectedCones}), 0)`.mapWith(
            Number,
          ),
        rejectedOpenCones:
          sql<number>`coalesce(sum(${orderLineProgress.rejectedOpenCones}), 0)`.mapWith(
            Number,
          ),
        lostCones:
          sql<number>`coalesce(sum(${orderLineProgress.lostCones}), 0)`.mapWith(
            Number,
          ),
        lostKg:
          sql<number>`round(coalesce(sum(${orderLineProgress.lostKg}), 0), 3)`.mapWith(
            Number,
          ),
        deliveredCones:
          sql<number>`coalesce(sum(${orderLineProgress.deliveredCones}), 0)`.mapWith(
            Number,
          ),
        deliveredKg:
          sql<number>`round(coalesce(sum(${orderLineProgress.deliveredKg}), 0), 3)`.mapWith(
            Number,
          ),
        hasLeftCones:
          sql<number>`coalesce(max(case when ${orderLines.status} <> 'completed' and ${orderLines.targetCones} is not null then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        leftCones:
          sql<number>`coalesce(sum(case when ${orderLines.status} <> 'completed' and ${orderLines.targetCones} is not null then greatest(0, ${orderLines.targetCones} - coalesce(${orderLineProgress.deliveredCones}, 0)) else 0 end), 0)`.mapWith(
            Number,
          ),
        hasLeftKg:
          sql<number>`coalesce(max(case when ${orderLines.status} <> 'completed' and ${orderLines.targetKg} is not null then 1 else 0 end), 0)`.mapWith(
            Number,
          ),
        leftKg:
          sql<number>`round(coalesce(sum(case when ${orderLines.status} <> 'completed' and ${orderLines.targetKg} is not null then greatest(0, ${orderLines.targetKg} - coalesce(${orderLineProgress.deliveredKg}, 0)) else 0 end), 0), 3)`.mapWith(
            Number,
          ),
        weighedSentKg: sql<
          number | null
        >`round(sum(${orderLineProgress.weighedSentKg}), 3)`.mapWith((v) =>
          v === null || v === undefined ? null : Number(v),
        ),
        weighedReturnedKg: sql<
          number | null
        >`round(sum(${orderLineProgress.weighedReturnedKg}), 3)`.mapWith((v) =>
          v === null || v === undefined ? null : Number(v),
        ),
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .leftJoin(
        orderLineProgress,
        eq(orderLineProgress.orderLineId, orderLines.id),
      )
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .where(nonCancelledBase),
    db
      .select({
        lineId: orderLines.id,
        orderId: orders.id,
        orderNumber: orders.number,
        date: orders.date,
        partyId: orders.partyId,
        partyName: partyNameExpr,
        jobWorkerId: orderLines.jobWorkerId,
        jobWorkerName: parties.name,
        denier: orderLines.denier,
        colorId: orderLines.colorId,
        colorName: colors.name,
        targetCones: orderLines.targetCones,
        targetKg: orderLines.targetKg,
        status: orderLines.status,
        ...storedProgressColumns,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .leftJoin(
        orderLineProgress,
        eq(orderLineProgress.orderLineId, orderLines.id),
      )
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .leftJoin(parties, eq(parties.id, orderLines.jobWorkerId))
      .where(and(base, cursorCond))
      .orderBy(order(orders.date), order(orderLines.id))
      .limit(REGISTER_BATCH + 1),
  ]);

  const pageSlice = pageRows.slice(0, REGISTER_BATCH);
  const last = pageSlice.at(-1);

  const entries: TrackerEntry[] = pageSlice.map((row) => {
    const { progress, needs, stage } = progressFromStoredRow(row, row.status);
    const isCancelled = row.status === "cancelled";
    const isFinished = row.status === "completed";
    const leftCones =
      isCancelled || isFinished || row.targetCones === null
        ? null
        : Math.max(0, row.targetCones - progress.deliveredCones);
    const leftKg =
      isCancelled || isFinished || row.targetKg === null
        ? null
        : roundKg(Math.max(0, row.targetKg - progress.deliveredKg));
    const weightDiffKg =
      row.pWeighedSentKg !== null && row.pWeighedReturnedKg !== null
        ? computeWeightDiffKg(row.pWeighedSentKg, row.pWeighedReturnedKg)
        : null;
    return {
      id: row.lineId,
      kind: "order_row",
      date: row.date,
      refNo: formatOrderNumber(row.orderNumber),
      partyId: row.partyId,
      partyName: row.partyName,
      jobWorkerId: row.jobWorkerId,
      jobWorkerName: row.jobWorkerName ?? null,
      denier: row.denier,
      colorId: row.colorId,
      colorName: row.colorName ?? null,
      orderId: row.orderId,
      lotNo: null,
      orderedCones: isCancelled ? null : row.targetCones,
      orderedKg: isCancelled ? null : row.targetKg,
      sentCones: progress.sentCones,
      sentKg: progress.sentKg,
      goodCones: progress.goodCones,
      goodKg: progress.goodKg,
      rejectedCones: progress.rejectedCones,
      rejectedOpenCones: progress.rejectedOpenCones,
      lostCones: progress.lostCones,
      lostKg: progress.lostKg,
      deliveredCones: progress.deliveredCones,
      deliveredKg: progress.deliveredKg,
      leftCones,
      leftKg,
      weightDiffKg,
      counted: progress.counted,
      stage,
      needs,
    };
  });

  const agg = aggRows[0];
  const totals: TrackerTotals = {
    orderedCones: agg?.orderedCones ?? 0,
    orderedKg: roundKg(agg?.orderedKg ?? 0),
    sentCones: agg?.sentCones ?? 0,
    sentKg: roundKg(agg?.sentKg ?? 0),
    goodCones: agg?.goodCones ?? 0,
    goodKg: roundKg(agg?.goodKg ?? 0),
    rejectedCones: agg?.rejectedCones ?? 0,
    rejectedOpenCones: agg?.rejectedOpenCones ?? 0,
    lostCones: agg?.lostCones ?? 0,
    lostKg: roundKg(agg?.lostKg ?? 0),
    deliveredCones: agg?.deliveredCones ?? 0,
    deliveredKg: roundKg(agg?.deliveredKg ?? 0),
    leftCones: agg?.hasLeftCones ? (agg.leftCones ?? 0) : null,
    leftKg: agg?.hasLeftKg ? roundKg(agg.leftKg ?? 0) : null,
    weightDiffKg:
      agg && agg.weighedSentKg !== null && agg.weighedReturnedKg !== null
        ? computeWeightDiffKg(agg.weighedSentKg, agg.weighedReturnedKg)
        : null,
  };

  return {
    tab: "orders",
    entries,
    next:
      last && pageRows.length > REGISTER_BATCH
        ? { scope, date: last.date, id: last.lineId }
        : null,
    totals,
    count: totalRows[0]?.count ?? 0,
  };
}

/** An order row as read before a Delivery Challan changes its status. */
const finishingColumns = {
  id: orderLines.id,
  orderId: orderLines.orderId,
  position: orderLines.position,
  status: orderLines.status,
  orderNumber: orders.number,
  orderStatus: orders.status,
};
type FinishingRow = {
  id: string;
  orderId: string;
  position: number;
  status: string;
  orderNumber: number;
  orderStatus: string;
};

/** One History record for each order whose rows changed status. */
function finishedRowHistory(
  companyId: string,
  rows: readonly FinishingRow[],
  rowStatus: ReadonlyMap<string, OrderStatus>,
  orderStatus: ReadonlyMap<string, OrderStatus>,
): HistoryRecord[] {
  const byOrder = new Map<string, FinishingRow[]>();
  for (const row of rows) {
    const list = byOrder.get(row.orderId) ?? [];
    list.push(row);
    byOrder.set(row.orderId, list);
  }
  const state = (row: FinishingRow, status: string) => ({
    id: row.id,
    position: row.position,
    status,
    statusReason: null,
  });
  return [...byOrder].flatMap(([orderId, list]) => {
    list.sort((a, b) => a.position - b.position);
    const [first] = list;
    if (!first) return [];
    const order = { status: first.orderStatus, statusReason: null };
    return orderHistory(
      "edited",
      { id: orderId, number: first.orderNumber, companyId },
      orderStatusChanges(
        order,
        { ...order, status: orderStatus.get(orderId) ?? order.status },
        list.map((row) => state(row, row.status)),
        list.map((row) => state(row, rowStatus.get(row.id) ?? row.status)),
      ),
    );
  });
}

/**
 * Syncs `order_lines.finished_by` when a delivery challan is saved:
 * - Marks every line in `finishLineIds` as `completed` with `finishedBy = challanId`.
 * - Reopens lines previously finished by this challan that are no longer in `finishLineIds`.
 * - Updates parent order status accordingly.
 * Returns the History records of the orders it changed.
 */
export async function syncChallanFinishedLines(
  tx: Transaction,
  companyId: string,
  challanId: string,
  finishLineIds: readonly string[],
  now: string,
): Promise<HistoryRecord[]> {
  const previous = await tx
    .select(finishingColumns)
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(
      and(
        eq(orders.companyId, companyId),
        eq(orderLines.finishedBy, challanId),
      ),
    )
    .for("update");

  const nextSet = new Set(finishLineIds);
  const reopenIds = previous
    .filter((row) => !nextSet.has(row.id))
    .map((row) => row.id);
  const affectedOrderIds = new Set(previous.map((row) => row.orderId));
  // Rows that may change status, as they were.
  const touched: FinishingRow[] = previous.filter(
    (row) => !nextSet.has(row.id),
  );
  const rowStatus = new Map<string, OrderStatus>(
    reopenIds.map((id) => [id, "open"]),
  );

  if (reopenIds.length) {
    await tx
      .update(orderLines)
      .set({
        status: "open",
        finishedBy: null,
        statusChangedAt: now,
        updatedAt: now,
      })
      .where(inArray(orderLines.id, reopenIds));
  }

  if (finishLineIds.length) {
    const targets = await tx
      .select(finishingColumns)
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(
        and(
          inArray(orderLines.id, [...nextSet]),
          eq(orders.companyId, companyId),
          isNull(orders.deletedAt),
          ne(orderLines.status, "cancelled"),
        ),
      )
      .for("update");
    if (targets.length !== nextSet.size) {
      throw new RegisterError("invalid_request", 400);
    }
    for (const target of targets) {
      affectedOrderIds.add(target.orderId);
      touched.push(target);
      rowStatus.set(target.id, "completed");
    }
    await tx
      .update(orderLines)
      .set({
        status: "completed",
        finishedBy: challanId,
        statusChangedAt: now,
        updatedAt: now,
      })
      .where(inArray(orderLines.id, [...nextSet]));
  }

  const orderStatus = await refreshOrderStatuses(
    tx,
    [...affectedOrderIds],
    now,
  );
  const touchedLineIds = [...new Set([...reopenIds, ...finishLineIds])];
  if (touchedLineIds.length) {
    await recalculateOrderLineProgress(tx, companyId, touchedLineIds, now);
  }
  return finishedRowHistory(companyId, touched, rowStatus, orderStatus);
}

/** Reopens any order lines finished by a deleted delivery challan. */
export async function reopenLinesFinishedBy(
  tx: Transaction,
  companyId: string,
  challanId: string,
  now: string,
): Promise<HistoryRecord[]> {
  const finished = await tx
    .select(finishingColumns)
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(
      and(
        eq(orders.companyId, companyId),
        eq(orderLines.finishedBy, challanId),
      ),
    )
    .for("update");
  if (!finished.length) return [];
  await tx
    .update(orderLines)
    .set({
      status: "open",
      finishedBy: null,
      statusChangedAt: now,
      updatedAt: now,
    })
    .where(
      inArray(
        orderLines.id,
        finished.map((row) => row.id),
      ),
    );
  const orderIds = [...new Set(finished.map((row) => row.orderId))];
  const orderStatus = await refreshOrderStatuses(tx, orderIds, now);
  await recalculateOrderLineProgress(
    tx,
    companyId,
    finished.map((row) => row.id),
    now,
  );
  return finishedRowHistory(
    companyId,
    finished,
    new Map(finished.map((row) => [row.id, "open"])),
    orderStatus,
  );
}

async function refreshOrderStatuses(
  tx: Transaction,
  orderIds: readonly string[],
  now: string,
): Promise<Map<string, OrderStatus>> {
  const statuses = new Map<string, OrderStatus>();
  for (const orderId of orderIds) {
    const lines = await tx
      .select({ status: orderLines.status })
      .from(orderLines)
      .where(eq(orderLines.orderId, orderId));
    const parsed = lines.map((line) => ({
      status: (ORDER_STATUSES.includes(line.status as OrderStatus)
        ? line.status
        : "open") as OrderStatus,
    }));
    const nextStatus = deriveOrderStatus(parsed);
    statuses.set(orderId, nextStatus);
    await tx
      .update(orders)
      .set({ status: nextStatus, statusChangedAt: now, updatedAt: now })
      .where(eq(orders.id, orderId));
  }
  return statuses;
}

/** Soft-deletes or restores `delivery_lines` for a delivery challan. */
export async function syncDeliveryLinesDeletion(
  tx: Transaction,
  recordId: string,
  companyId: string,
  deletedAt: string | null,
  now = new Date().toISOString(),
): Promise<void> {
  const affected = await tx
    .select({ orderLineId: deliveryLines.orderLineId })
    .from(deliveryLines)
    .where(
      and(
        eq(deliveryLines.recordId, recordId),
        eq(deliveryLines.companyId, companyId),
      ),
    );
  await tx
    .update(deliveryLines)
    .set({ deletedAt })
    .where(
      and(
        eq(deliveryLines.recordId, recordId),
        eq(deliveryLines.companyId, companyId),
      ),
    );
  const lineIds = affected.flatMap((row) =>
    row.orderLineId ? [row.orderLineId] : [],
  );
  if (lineIds.length) {
    await recalculateOrderLineProgress(tx, companyId, lineIds, now);
  }
}
