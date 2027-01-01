/**
 * Server module for the new Job Work flow (`job_work` operation records, lots,
 * returns, rejects, re-dyeing, workers, next numbers, past cones), Order rows
 * progress/register.
 */
import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  gt,
  gte,
  lt,
  lte,
  ne,
  not,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { operationRequestResultSchema } from "@kataria-syntex/shared/challan";
import {
  DC_BOX_COUNTER,
  JW_BOX_COUNTER,
  LOT_COUNTER,
  computeLotState,
  computeLotTotals,
  jobWorkTotals,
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
} from "@kataria-syntex/shared/job-work-flow";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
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
import { claimChallanNumber, releaseChallanNumbers } from "./challan-numbers";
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

/** Preview-only counter values for the Job Work and Delivery forms. */
export async function getNextNumbers(
  db: Database,
  companyId: string,
): Promise<NextNumbersPreview> {
  const [lot, jobBox, deliveryBox] = await Promise.all([
    peekReservedCounter(db, companyId, LOT_COUNTER),
    peekReservedCounter(db, companyId, JW_BOX_COUNTER),
    peekReservedCounter(db, companyId, DC_BOX_COUNTER),
  ]);
  return { lot, jobBox, deliveryBox };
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

/** Loads order metadata (orderNo, partyName) for lot allocations. */
async function resolveAllocations(
  tx: Transaction,
  companyId: string,
  allocations: readonly {
    orderId: string;
    cones: number | null;
  }[],
): Promise<
  {
    orderId: string;
    orderNo: string;
    partyName: string;
    cones: number | null;
  }[]
> {
  if (!allocations.length) return [];
  const orderIds = [...new Set(allocations.map((alloc) => alloc.orderId))];
  const rows = await tx
    .select({
      orderId: orders.id,
      orderNo: orders.orderNo,
      partyName: parties.name,
    })
    .from(orders)
    .innerJoin(parties, eq(parties.id, orders.partyId))
    .where(
      and(
        inArray(orders.id, orderIds),
        eq(orders.companyId, companyId),
        isNull(orders.deletedAt),
      ),
    );
  const byOrder = new Map(rows.map((row) => [row.orderId, row]));
  return allocations.map((alloc) => {
    const info = byOrder.get(alloc.orderId);
    if (!info) {
      throw new RegisterError("invalid_request", 400);
    }
    return {
      orderId: info.orderId,
      orderNo: info.orderNo,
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
        cones: jobWorkLotOrders.cones,
        position: jobWorkLotOrders.position,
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
      orderNo: row.orderNo ?? "",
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
      cones: jobWorkLotOrders.cones,
      position: jobWorkLotOrders.position,
      orderNo: orders.orderNo,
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
      orderNo: row.orderNo ?? "",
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
    await recalculateOrderProgressForLots(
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
        // A draft has no number of its own, so it always takes the next one.
        if (
          (draftId && (id !== null || input.typedNumber)) ||
          (input.typedNumber && !fields.makeChallan)
        ) {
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
          const { sentCones, sentKg } = computeLotTotals(
            boxes,
            fields.tareItems,
          );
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

        // A challan keeps its type; "No challan" gives its number up.
        if (previous?.challanNo && fields.makeChallan) {
          if (previous.typeId !== fields.typeId)
            throw new RegisterError("invalid_request", 400);
        }
        const typeId = fields.typeId ?? "";
        const numbered = fields.makeChallan
          ? await claimChallanNumber(tx, {
              company: companyId,
              recordId,
              typeId,
              challanType: "job_work",
              date: fields.date,
              typed: input.typedNumber,
              previous: previous?.challanNo
                ? { ...previous, typeId, challanNo: previous.challanNo }
                : null,
            })
          : { challanNo: null, typeName: "" };
        if (previous?.challanNo && !fields.makeChallan)
          await releaseChallanNumbers(tx, [recordId]);

        const totals = jobWorkTotals(savedLots, fields.tareItems);
        const record: JobWorkRecord = jobWorkRecordSchema.parse({
          companyId,
          date: fields.date,
          jobWorkerId: fields.jobWorkerId,
          jobWorkerName,
          deliveryLocationId: fields.deliveryLocationId,
          deliveryLocationLabel: location.address,
          remarks: fields.remarks,
          makeChallan: fields.makeChallan,
          typeId: fields.makeChallan ? fields.typeId : null,
          typeName: numbered.typeName,
          tareItems: fields.tareItems,
          id: recordId,
          revision: (previous?.revision ?? 0) + 1,
          updatedAt: now,
          challanNo: numbered.challanNo,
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

        // Capture orders and re-dye sources touched before replacing rows.
        const touchedLotIds = [
          ...new Set([
            ...existingLots.map((lot) => lot.id),
            ...savedLots.map((lot) => lot.id),
          ]),
        ];
        const prevAllocOrderIds = touchedLotIds.length
          ? (
              await tx
                .select({ orderId: jobWorkLotOrders.orderId })
                .from(jobWorkLotOrders)
                .where(inArray(jobWorkLotOrders.lotId, touchedLotIds))
            ).map((row) => row.orderId)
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
        const sourceOrderIds = affectedSourceLotIds.length
          ? (
              await tx
                .select({ orderId: jobWorkLotOrders.orderId })
                .from(jobWorkLotOrders)
                .where(inArray(jobWorkLotOrders.lotId, affectedSourceLotIds))
            ).map((row) => row.orderId)
          : [];
        const affectedOrderIds = [
          ...new Set([
            ...prevAllocOrderIds,
            ...allocInserts.map((a) => a.orderId),
            ...sourceOrderIds,
          ]),
        ];
        if (affectedOrderIds.length) {
          await recalculateOrderProgress(tx, companyId, affectedOrderIds, now);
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

    await recalculateOrderProgressForLots(tx, companyId, [lotId], now);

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
    await recalculateOrderProgressForLots(tx, companyId, uniqueIds, now);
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

    await recalculateOrderProgressForLots(tx, companyId, [lot.id], now);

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

    await recalculateOrderProgressForLots(tx, companyId, [lot.id], now);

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
    await recalculateOrderProgressForLots(tx, companyId, [lotId], now);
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
          orderNo: string;
          partyName: string;
          cones: number | null;
        }[]
      | undefined;
    if (input.allocations !== undefined) {
      const prevAllocRows = await tx
        .select({ orderId: jobWorkLotOrders.orderId })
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
            cones: alloc.cones,
            position,
          })),
        );
      }
      await tx
        .update(jobWorkLots)
        .set({ updatedAt: now })
        .where(eq(jobWorkLots.id, lotId));
      await recalculateOrderProgress(
        tx,
        companyId,
        [
          ...prevAllocRows.map((row) => row.orderId),
          ...resolvedAllocs.map((alloc) => alloc.orderId),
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
    await recalculateOrderProgressForLots(tx, companyId, [lotId], now);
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

/** Computes OrderRowProgress plus weighed sent/returned kg per order. */
export async function computeOrderProgressAndWeighed(
  db: Db,
  companyId: string,
  orderRows: readonly {
    id: string;
    status: string;
    targetCones: number | null;
    targetKg: number | null;
  }[],
  sequential = false,
): Promise<{
  progressMap: Map<string, OrderRowProgress>;
  weighedByOrder: Map<
    string,
    { sentKg: number; returnedKg: number; hasBoth: boolean }
  >;
}> {
  const result = new Map<string, OrderRowProgress>();
  if (!orderRows.length) {
    return { progressMap: result, weighedByOrder: new Map() };
  }
  const orderIds = orderRows.map((row) => row.id);

  let linkRows: LotOrderRow[];
  let deliveryRows: {
    orderId: string | null;
    cones: number | null;
    netKg: number;
  }[];
  if (sequential) {
    linkRows = await db
      .select()
      .from(jobWorkLotOrders)
      .where(inArray(jobWorkLotOrders.orderId, orderIds));
    deliveryRows = await db
      .select({
        orderId: deliveryLines.orderId,
        cones: deliveryLines.cones,
        netKg: deliveryLines.netKg,
      })
      .from(deliveryLines)
      .where(
        and(
          eq(deliveryLines.companyId, companyId),
          isNull(deliveryLines.deletedAt),
          inArray(deliveryLines.orderId, orderIds),
        ),
      );
  } else {
    [linkRows, deliveryRows] = await Promise.all([
      db
        .select()
        .from(jobWorkLotOrders)
        .where(inArray(jobWorkLotOrders.orderId, orderIds)),
      db
        .select({
          orderId: deliveryLines.orderId,
          cones: deliveryLines.cones,
          netKg: deliveryLines.netKg,
        })
        .from(deliveryLines)
        .where(
          and(
            eq(deliveryLines.companyId, companyId),
            isNull(deliveryLines.deletedAt),
            inArray(deliveryLines.orderId, orderIds),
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
  const lotsByOrder = new Map<string, LotRow[]>();
  for (const link of linkRows) {
    const lot = activeLotById.get(link.lotId);
    if (!lot) continue;
    const list = lotsByOrder.get(link.orderId) ?? [];
    if (!list.some((item) => item.id === lot.id)) list.push(lot);
    lotsByOrder.set(link.orderId, list);
  }
  const deliveriesByOrder = new Map<
    string,
    { cones: number | null; netKg: number }[]
  >();
  for (const row of deliveryRows) {
    if (!row.orderId) continue;
    const list = deliveriesByOrder.get(row.orderId) ?? [];
    list.push({ cones: row.cones, netKg: row.netKg });
    deliveriesByOrder.set(row.orderId, list);
  }

  const weighedByOrder = new Map<
    string,
    { sentKg: number; returnedKg: number; hasBoth: boolean }
  >();
  for (const order of orderRows) {
    const orderLots = lotsByOrder.get(order.id) ?? [];
    let weighedSent = 0;
    let weighedRet = 0;
    let hasBoth = false;
    for (const lot of orderLots) {
      const lotRets = returnsByLot.get(lot.id) ?? [];
      const hasRetKg = lotRets.some((ret) => ret.kg !== null);
      if (lot.sentKg !== null && hasRetKg) {
        hasBoth = true;
        weighedSent += lot.sentKg;
        weighedRet += lotRets.reduce((sum, ret) => sum + (ret.kg ?? 0), 0);
      }
    }
    weighedByOrder.set(order.id, {
      sentKg: roundKg(weighedSent),
      returnedKg: roundKg(weighedRet),
      hasBoth,
    });
    const progress = computeOrderRowProgress(order.id, {
      orderedCones: order.targetCones,
      orderedKg: order.targetKg,
      status: order.status,
      lots: orderLots.map((lot) => ({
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
          cones: alloc.cones,
        })),
      })),
      deliveries: deliveriesByOrder.get(order.id) ?? [],
    });
    result.set(order.id, progress);
  }
  return { progressMap: result, weighedByOrder };
}

/**
 * Recomputes and stores progress columns on `orders` inside the caller's
 * transaction (sequential queries for TiDB HTTP safety).
 */
export async function recalculateOrderProgress(
  tx: Transaction,
  companyId: string,
  orderIds: readonly string[],
  now = new Date().toISOString(),
): Promise<void> {
  const uniqueIds = [...new Set(orderIds.filter(Boolean))];
  if (!uniqueIds.length) return;

  const orderRows = await tx
    .select({
      id: orders.id,
      status: orders.status,
      targetCones: orders.targetCones,
      targetKg: orders.targetKg,
    })
    .from(orders)
    .where(
      and(
        inArray(orders.id, uniqueIds),
        eq(orders.companyId, companyId),
        isNull(orders.deletedAt),
      ),
    );
  if (!orderRows.length) return;

  const { progressMap, weighedByOrder } = await computeOrderProgressAndWeighed(
    tx,
    companyId,
    orderRows,
    true,
  );
  for (const order of orderRows) {
    const progress =
      progressMap.get(order.id) ??
      emptyProgress(order.targetCones, order.targetKg);
    const weighed = weighedByOrder.get(order.id);
    const needs = orderRowNeeds(order.status, progress);
    const stage = computeOrderRowStage(order.status, progress);
    await tx
      .update(orders)
      .set({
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
      })
      .where(and(eq(orders.id, order.id), eq(orders.companyId, companyId)));
  }
}

async function recalculateOrderProgressForLots(
  tx: Transaction,
  companyId: string,
  lotIds: readonly string[],
  now: string,
): Promise<void> {
  const uniqueLotIds = [...new Set(lotIds.filter(Boolean))];
  if (!uniqueLotIds.length) return;
  const links = await tx
    .select({ orderId: jobWorkLotOrders.orderId })
    .from(jobWorkLotOrders)
    .where(inArray(jobWorkLotOrders.lotId, uniqueLotIds));
  const orderIds = [...new Set(links.map((row) => row.orderId))];
  if (orderIds.length) {
    await recalculateOrderProgress(tx, companyId, orderIds, now);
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

/** SQL filter predicate for `needs` backed by `orders` stored columns. */
export function orderRowNeedsSql(need?: OrderRowNeed): SQL {
  const activeStatus = notInArray(orders.status, ["cancelled", "completed"]);
  switch (need) {
    case "cancelled":
      return eq(orders.status, "cancelled");
    case "finished":
      return eq(orders.status, "completed");
    case "to_send":
      return and(activeStatus, eq(orders.needToSend, 1)) as SQL;
    case "at_worker":
      return and(activeStatus, eq(orders.needAtWorker, 1)) as SQL;
    case "ready":
      return and(activeStatus, eq(orders.needReady, 1)) as SQL;
    default:
      return activeStatus;
  }
}

/**
 * SQL predicate for `OrderRowStage` backed by `orders` stored columns, matching
 * `computeOrderRowStage` precedence (cancelled, finished, ready, at_worker, not_sent).
 */
export function orderRowStageSql(
  _db: Db,
  _companyId: string,
  stage: OrderRowStage,
): SQL {
  const activeStatus = notInArray(orders.status, ["cancelled", "completed"]);
  switch (stage) {
    case "cancelled":
      return eq(orders.status, "cancelled");
    case "finished":
      return eq(orders.status, "completed");
    case "ready":
      return and(activeStatus, eq(orders.needReady, 1)) as SQL;
    case "at_worker":
      return and(
        activeStatus,
        eq(orders.needReady, 0),
        eq(orders.needAtWorker, 1),
      ) as SQL;
    case "not_sent":
      return and(
        activeStatus,
        eq(orders.needReady, 0),
        eq(orders.needAtWorker, 0),
      ) as SQL;
  }
}

const jobWorkerAlias = alias(parties, "job_worker");

function progressFromStoredOrder(row: {
  targetCones: number | null;
  targetKg: number | null;
  status: string;
  sentCones: number;
  sentKg: number;
  toSendCones: number | null;
  toSendKg: number | null;
  pendingCones: number;
  pendingKg: number;
  goodCones: number;
  goodKg: number;
  readyCones: number | null;
  readyKg: number | null;
  rejectedCones: number;
  rejectedOpenCones: number;
  lostCones: number;
  lostKg: number;
  deliveredCones: number;
  deliveredKg: number;
  counted: number;
  hasReturn: number;
  hasOpenLot: number;
}): { progress: OrderRowProgress; needs: OrderRowNeeds; stage: OrderRowStage } {
  const progress: OrderRowProgress = {
    orderedCones: row.targetCones,
    orderedKg: row.targetKg,
    sentCones: row.sentCones,
    sentKg: row.sentKg,
    toSendCones: row.toSendCones,
    toSendKg: row.toSendKg,
    pendingCones: row.pendingCones,
    pendingKg: row.pendingKg,
    goodCones: row.goodCones,
    goodKg: row.goodKg,
    readyCones: row.readyCones,
    readyKg: row.readyKg,
    rejectedCones: row.rejectedCones,
    rejectedOpenCones: row.rejectedOpenCones,
    lostCones: row.lostCones,
    lostKg: row.lostKg,
    deliveredCones: row.deliveredCones,
    deliveredKg: row.deliveredKg,
    counted: row.counted !== 0,
    hasReturn: row.hasReturn !== 0,
    hasOpenLot: row.hasOpenLot !== 0,
  };
  return {
    progress,
    needs: orderRowNeeds(row.status, progress),
    stage: computeOrderRowStage(row.status, progress),
  };
}

/** Order board register (`GET /orders/rows`) with SQL stage filtering and paging. */
export async function listOrderRows(
  db: Database,
  query: Omit<OrderRowRegisterQuery, "cursor">,
  scope: string,
  cursor?: OrderRowCursor,
): Promise<OrderRowPage> {
  const partyNameExpr = sql<string>`coalesce(${parties.name}, 'Unknown party')`;
  const base = and(
    eq(orders.companyId, query.company),
    isNull(orders.deletedAt),
    query.ids?.length ? inArray(orders.id, query.ids) : undefined,
    query.party ? eq(orders.partyId, query.party) : undefined,
    query.worker ? eq(orders.jobWorkerId, query.worker) : undefined,
    query.denier
      ? sql`lower(${orders.denier}) = ${query.denier.trim().toLowerCase()}`
      : undefined,
    query.color ? eq(orders.colorId, query.color) : undefined,
    ...registerWords(query.q).map((word) =>
      containsWord(
        word,
        orders.orderNo,
        orders.denier,
        colors.name,
        partyNameExpr,
        jobWorkerAlias.name,
      ),
    ),
  );

  // When `ids` is supplied without an explicit `needs`, return all asked-for
  // orders (including finished or cancelled).
  const needsFilter = query.needs
    ? orderRowNeedsSql(query.needs)
    : query.ids?.length
      ? undefined
      : orderRowNeedsSql(undefined);
  const rowPageSize = query.ids?.length
    ? Math.max(REGISTER_BATCH, query.ids.length)
    : REGISTER_BATCH;

  const sortCol =
    query.sort === "party" ? sql<string>`lower(${partyNameExpr})` : orders.date;
  const sameDateTie = cursor ? lt(orders.id, cursor.id) : undefined;
  const otherDateTie = cursor
    ? or(
        lt(orders.date, cursor.date),
        and(eq(orders.date, cursor.date), lt(orders.id, cursor.id)),
      )
    : undefined;
  const cursorPredicate = cursor
    ? registerAfter(
        sortCol,
        query.direction,
        query.sort === "date" ? cursor.date : (cursor.value ?? null),
        query.sort === "date" ? sameDateTie : otherDateTie,
      )
    : undefined;

  const activeSql = notInArray(orders.status, ["cancelled", "completed"]);
  const hasWords = registerWords(query.q).length > 0;
  const summaryBase = db
    .select({
      activeCount:
        sql<number>`coalesce(sum(case when ${activeSql} then 1 else 0 end), 0)`.mapWith(
          Number,
        ),
      cancelledCount:
        sql<number>`coalesce(sum(case when ${eq(orders.status, "cancelled")} then 1 else 0 end), 0)`.mapWith(
          Number,
        ),
      finishedCount:
        sql<number>`coalesce(sum(case when ${eq(orders.status, "completed")} then 1 else 0 end), 0)`.mapWith(
          Number,
        ),
      toSendCount:
        sql<number>`coalesce(sum(case when ${and(activeSql, eq(orders.needToSend, 1))} then 1 else 0 end), 0)`.mapWith(
          Number,
        ),
      atWorkerCount:
        sql<number>`coalesce(sum(case when ${and(activeSql, eq(orders.needAtWorker, 1))} then 1 else 0 end), 0)`.mapWith(
          Number,
        ),
      readyCount:
        sql<number>`coalesce(sum(case when ${and(activeSql, eq(orders.needReady, 1))} then 1 else 0 end), 0)`.mapWith(
          Number,
        ),
    })
    .from(orders)
    .$dynamic();
  const [rows, totalRows, summaryRows] = await Promise.all([
    db
      .select({
        id: orders.id,
        orderNo: orders.orderNo,
        date: orders.date,
        partyId: orders.partyId,
        partyName: partyNameExpr,
        deliveryLocationId: orders.deliveryLocationId,
        deliveryLocationAddress: orders.deliveryLocationAddress,
        denier: orders.denier,
        colorId: orders.colorId,
        colorName: colors.name,
        jobWorkerId: orders.jobWorkerId,
        jobWorkerName: jobWorkerAlias.name,
        targetCones: orders.targetCones,
        targetKg: orders.targetKg,
        status: orders.status,
        sentCones: orders.sentCones,
        sentKg: orders.sentKg,
        toSendCones: orders.toSendCones,
        toSendKg: orders.toSendKg,
        pendingCones: orders.pendingCones,
        pendingKg: orders.pendingKg,
        goodCones: orders.goodCones,
        goodKg: orders.goodKg,
        readyCones: orders.readyCones,
        readyKg: orders.readyKg,
        rejectedCones: orders.rejectedCones,
        rejectedOpenCones: orders.rejectedOpenCones,
        lostCones: orders.lostCones,
        lostKg: orders.lostKg,
        deliveredCones: orders.deliveredCones,
        deliveredKg: orders.deliveredKg,
        counted: orders.counted,
        hasReturn: orders.hasReturn,
        hasOpenLot: orders.hasOpenLot,
      })
      .from(orders)
      .leftJoin(parties, eq(parties.id, orders.partyId))
      .leftJoin(colors, eq(colors.id, orders.colorId))
      .leftJoin(jobWorkerAlias, eq(jobWorkerAlias.id, orders.jobWorkerId))
      .where(and(base, needsFilter, cursorPredicate))
      .orderBy(
        ...registerOrder(sortCol, query.direction),
        ...(query.sort === "date" ? [] : [desc(orders.date)]),
        desc(orders.id),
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
      .from(orders)
      .where(
        and(eq(orders.companyId, query.company), isNull(orders.deletedAt)),
      ),
    (hasWords
      ? summaryBase
          .leftJoin(parties, eq(parties.id, orders.partyId))
          .leftJoin(colors, eq(colors.id, orders.colorId))
          .leftJoin(jobWorkerAlias, eq(jobWorkerAlias.id, orders.jobWorkerId))
      : summaryBase
    ).where(base),
  ]);

  const page = rows.slice(0, rowPageSize);
  const last = page.at(-1);

  const items: OrderRowItem[] = page.map((row) => {
    const { progress, needs, stage } = progressFromStoredOrder(row);
    return {
      id: row.id,
      orderNo: row.orderNo,
      date: row.date,
      partyId: row.partyId,
      partyName: row.partyName,
      deliveryLocationId: row.deliveryLocationId,
      deliveryLocationAddress: row.deliveryLocationAddress,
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
            id: last.id,
            ...(query.sort === "date"
              ? {}
              : {
                  value: last.partyName.toLowerCase(),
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

/** An order as read before a Delivery Challan changes its status. */
const finishingColumns = {
  id: orders.id,
  orderNo: orders.orderNo,
  status: orders.status,
  statusReason: orders.statusReason,
};
type FinishingRow = {
  id: string;
  orderNo: string;
  status: string;
  statusReason: string | null;
};

function finishedOrderHistory(
  companyId: string,
  rows: readonly FinishingRow[],
  nextStatus: string,
): HistoryRecord[] {
  return rows.map((row) =>
    orderHistory(
      "edited",
      { id: row.id, orderNo: row.orderNo, companyId },
      orderStatusChanges(row, { status: nextStatus, statusReason: null }),
    ),
  );
}

/**
 * Syncs `orders.finished_by` when a delivery challan is saved:
 * - Marks every order in `finishOrderIds` as `completed` with `finishedBy = challanId`.
 * - Reopens orders finished by this challan that are absent from `finishOrderIds`.
 * Returns the History records of the orders it changed.
 */
export async function syncChallanFinishedOrders(
  tx: Transaction,
  companyId: string,
  challanId: string,
  finishOrderIds: readonly string[],
  now: string,
): Promise<HistoryRecord[]> {
  const previous = await tx
    .select(finishingColumns)
    .from(orders)
    .where(
      and(eq(orders.companyId, companyId), eq(orders.finishedBy, challanId)),
    )
    .for("update");

  const nextSet = new Set(finishOrderIds);
  const reopenRows = previous.filter((row) => !nextSet.has(row.id));
  const reopenIds = reopenRows.map((row) => row.id);
  const history: HistoryRecord[] = [];

  if (reopenIds.length) {
    await tx
      .update(orders)
      .set({
        status: "open",
        statusReason: null,
        finishedBy: null,
        statusChangedAt: now,
        revision: sql`${orders.revision} + 1`,
        updatedAt: now,
      })
      .where(inArray(orders.id, reopenIds));
    history.push(...finishedOrderHistory(companyId, reopenRows, "open"));
  }

  if (finishOrderIds.length) {
    const targets = await tx
      .select(finishingColumns)
      .from(orders)
      .where(
        and(
          inArray(orders.id, [...nextSet]),
          eq(orders.companyId, companyId),
          isNull(orders.deletedAt),
          ne(orders.status, "cancelled"),
        ),
      )
      .for("update");
    if (targets.length !== nextSet.size) {
      throw new RegisterError("invalid_request", 400);
    }
    const newlyCompleted = targets.filter((row) => row.status !== "completed");
    await tx
      .update(orders)
      .set({
        status: "completed",
        statusReason: null,
        finishedBy: challanId,
        statusChangedAt: now,
        revision: sql`${orders.revision} + 1`,
        updatedAt: now,
      })
      .where(inArray(orders.id, [...nextSet]));
    history.push(
      ...finishedOrderHistory(companyId, newlyCompleted, "completed"),
    );
  }

  const touchedOrderIds = [...new Set([...reopenIds, ...finishOrderIds])];
  if (touchedOrderIds.length) {
    await recalculateOrderProgress(tx, companyId, touchedOrderIds, now);
  }
  return history;
}

/** Reopens any orders finished by a deleted delivery challan. */
export async function reopenOrdersFinishedBy(
  tx: Transaction,
  companyId: string,
  challanId: string,
  now: string,
): Promise<HistoryRecord[]> {
  const finished = await tx
    .select(finishingColumns)
    .from(orders)
    .where(
      and(eq(orders.companyId, companyId), eq(orders.finishedBy, challanId)),
    )
    .for("update");
  if (!finished.length) return [];
  const finishedIds = finished.map((row) => row.id);
  await tx
    .update(orders)
    .set({
      status: "open",
      statusReason: null,
      finishedBy: null,
      statusChangedAt: now,
      revision: sql`${orders.revision} + 1`,
      updatedAt: now,
    })
    .where(inArray(orders.id, finishedIds));
  await recalculateOrderProgress(tx, companyId, finishedIds, now);
  return finishedOrderHistory(companyId, finished, "open");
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
    .select({ orderId: deliveryLines.orderId })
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
  const orderIds = affected.flatMap((row) =>
    row.orderId ? [row.orderId] : [],
  );
  if (orderIds.length) {
    await recalculateOrderProgress(tx, companyId, orderIds, now);
  }
}
