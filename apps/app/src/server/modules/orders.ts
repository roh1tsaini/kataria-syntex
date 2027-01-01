import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import type { ApiCode } from "@kataria-syntex/shared/errors";
import { formatOperationNumber } from "@kataria-syntex/shared/challan-core";
import { challanRecordSchema } from "@kataria-syntex/shared/challan";
import {
  computeOrderRowStage,
  computeWeightDiffKg,
  orderRowNeeds,
  type OrderRowNeed,
  type OrderRowNeeds,
  type OrderRowProgress,
  type OrderRowStage,
} from "@kataria-syntex/shared/flow-core";
import { indiaToday } from "@kataria-syntex/shared/india-time";
import {
  jobWorkRecordSchema,
  type OrderRowCursor,
  type OrderRowItem,
  type OrderRowPage,
  type OrderRowRegisterQuery,
} from "@kataria-syntex/shared/job-work-flow";
import {
  DEFAULT_ORDER_PREFIX,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import {
  orderRecordSchema,
  type OrderCursor,
  type OrderEnvelope,
  type OrderLinkedRecord,
  type OrderNumbering,
  type OrderRecord,
  type OrderSortKey,
} from "@kataria-syntex/shared/orders";
import {
  colors,
  deliveryLines,
  jobWorkLotOrders,
  jobWorkLots,
  operationRecords,
  orderNumbering,
  orders,
  parties,
} from "../db/schema";
import type { Database, Db } from "../lib/db";
import {
  containsWord,
  oppositeDirection,
  REGISTER_BATCH,
  registerAfter,
  registerBefore,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { ORDER_COUNTER, counterYear, readSeriesCounter } from "./flow-counters";
import { linkedRecord } from "./operation-register-rules";

export class OrderError extends Error {
  constructor(
    public readonly code: ApiCode,
    public readonly status: 400 | 404 | 409,
    public readonly field?: string,
  ) {
    super(code);
  }
}

export type OrderRow = typeof orders.$inferSelect;
const jobWorkerAlias = alias(parties, "job_worker");

/** What an order's own row keeps about its progress. */
const progressFields = {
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
};

/** Reads the progress an order keeps, with what it needs next. */
function orderProgressFromRow(
  row: Pick<OrderRow, keyof typeof progressFields>,
): { progress: OrderRowProgress; needs: OrderRowNeeds; stage: OrderRowStage } {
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

function presentOrderRecord(
  row: OrderRow,
  names: {
    partyName: string | null;
    colorName: string | null;
    jobWorkerName: string | null;
  },
): OrderRecord {
  const { progress, stage } = orderProgressFromRow(row);
  return orderRecordSchema.parse({
    id: row.id,
    companyId: row.companyId,
    orderNo: row.orderNo,
    number: row.number,
    date: row.date,
    partyId: row.partyId,
    partyName: names.partyName ?? "Unknown party",
    deliveryLocationId: row.deliveryLocationId,
    deliveryLocationAddress: row.deliveryLocationAddress,
    denier: row.denier,
    colorId: row.colorId,
    colorName: names.colorName ?? null,
    jobWorkerId: row.jobWorkerId,
    jobWorkerName: names.jobWorkerName ?? null,
    targetKg: row.targetKg,
    targetCones: row.targetCones,
    notes: row.notes,
    status: row.status,
    statusReason: row.statusReason,
    statusChangedAt: row.statusChangedAt,
    finishedBy: row.finishedBy ?? null,
    revision: row.revision,
    progress,
    stage,
    weightDiffKg: computeWeightDiffKg(row.weighedSentKg, row.weighedReturnedKg),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

/**
 * Sequential hydration inside a transaction (TiDB HTTP rejects overlapping
 * statements on one transaction handle).
 */
export async function hydrateOrders(
  db: Db,
  rows: readonly OrderRow[],
): Promise<OrderRecord[]> {
  if (!rows.length) return [];
  const partyIds = [
    ...new Set(
      rows.flatMap((row) =>
        row.jobWorkerId ? [row.partyId, row.jobWorkerId] : [row.partyId],
      ),
    ),
  ];
  const colorIds = [
    ...new Set(rows.flatMap((row) => (row.colorId ? [row.colorId] : []))),
  ];
  const partyRows = partyIds.length
    ? await db
        .select({ id: parties.id, name: parties.name })
        .from(parties)
        .where(inArray(parties.id, partyIds))
    : [];
  const colorRows = colorIds.length
    ? await db
        .select({ id: colors.id, name: colors.name })
        .from(colors)
        .where(inArray(colors.id, colorIds))
    : [];
  const partyMap = new Map(partyRows.map((p) => [p.id, p.name]));
  const colorMap = new Map(colorRows.map((c) => [c.id, c.name]));
  return rows.map((row) =>
    presentOrderRecord(row, {
      partyName: partyMap.get(row.partyId) ?? null,
      colorName: row.colorId ? (colorMap.get(row.colorId) ?? null) : null,
      jobWorkerName: row.jobWorkerId
        ? (partyMap.get(row.jobWorkerId) ?? null)
        : null,
    }),
  );
}

/** Reads the firm's order numbering format and next number for `date`. */
export async function getOrderNumbering(
  db: Database,
  companyId: string,
  date = indiaToday(),
): Promise<OrderNumbering> {
  const [settingsRows, continuousNext, yearlyNext] = await Promise.all([
    db
      .select()
      .from(orderNumbering)
      .where(eq(orderNumbering.companyId, companyId))
      .limit(1),
    readSeriesCounter(db, companyId, ORDER_COUNTER, ""),
    readSeriesCounter(db, companyId, ORDER_COUNTER, counterYear(true, date)),
  ]);
  const settings = settingsRows[0];
  const prefix = settings?.prefix ?? DEFAULT_ORDER_PREFIX;
  const suffix = settings?.suffix ?? "";
  const resetOnFinancialYear = Boolean(settings?.resetOnFinancialYear);
  const nextNumber = resetOnFinancialYear ? yearlyNext : continuousNext;
  return {
    prefix,
    suffix,
    resetOnFinancialYear,
    nextNumber,
    nextOrderNo: formatOperationNumber(prefix, nextNumber, suffix),
  };
}

/** Null for an unreadable record, and for a challan that names no order. */
function decodeLinkedRecord(
  kind: string,
  data: string,
): OrderLinkedRecord | null {
  try {
    const schema =
      kind === "job_work" ? jobWorkRecordSchema : challanRecordSchema;
    const record = schema.parse(JSON.parse(data));
    return "challanType" in record && record.challanType === "custom"
      ? null
      : linkedRecord(record);
  } catch {
    return null;
  }
}

/**
 * Every non-deleted document an order traces: `job_work` records through
 * `job_work_lot_orders` + `job_work_lots`, and delivery challans through
 * `delivery_lines`, each record counted once.
 */
async function readOrderLinkedRecords(
  db: Database,
  companyId: string,
  orderId: string,
): Promise<OrderLinkedRecord[]> {
  const [jwLinks, deliveredRows] = await Promise.all([
    db
      .select({ recordId: jobWorkLots.recordId })
      .from(jobWorkLotOrders)
      .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkLotOrders.lotId))
      .where(
        and(
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
          eq(jobWorkLotOrders.orderId, orderId),
        ),
      ),
    db
      .select({ recordId: deliveryLines.recordId })
      .from(deliveryLines)
      .where(
        and(
          eq(deliveryLines.companyId, companyId),
          isNull(deliveryLines.deletedAt),
          eq(deliveryLines.orderId, orderId),
        ),
      ),
  ]);
  const recordIds = [
    ...new Set([
      ...jwLinks.map((row) => row.recordId),
      ...deliveredRows.map((row) => row.recordId),
    ]),
  ];
  if (!recordIds.length) return [];
  const opRows = await db
    .select({
      kind: operationRecords.kind,
      data: operationRecords.data,
    })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.companyId, companyId),
        inArray(operationRecords.kind, ["job_work", "challan"]),
        isNull(operationRecords.deletedAt),
        inArray(operationRecords.id, recordIds),
      ),
    );
  return opRows
    .flatMap((row) => decodeLinkedRecord(row.kind, row.data) ?? [])
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.number.localeCompare(a.number) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 500);
}

export async function getOrder(
  db: Database,
  id: string,
  companyId?: string,
): Promise<OrderEnvelope> {
  const [joined] = await db
    .select({
      order: orders,
      partyName: parties.name,
      colorName: colors.name,
      jobWorkerName: jobWorkerAlias.name,
    })
    .from(orders)
    .leftJoin(parties, eq(parties.id, orders.partyId))
    .leftJoin(colors, eq(colors.id, orders.colorId))
    .leftJoin(jobWorkerAlias, eq(jobWorkerAlias.id, orders.jobWorkerId))
    .where(
      and(
        eq(orders.id, id),
        isNull(orders.deletedAt),
        companyId ? eq(orders.companyId, companyId) : undefined,
      ),
    )
    .limit(1);
  if (!joined) throw new OrderError("not_found", 404);
  const linkedRecords = await readOrderLinkedRecords(
    db,
    joined.order.companyId,
    joined.order.id,
  );
  return {
    order: presentOrderRecord(joined.order, {
      partyName: joined.partyName,
      colorName: joined.colorName,
      jobWorkerName: joined.jobWorkerName,
    }),
    linkedRecords,
  };
}

type ListQuery = {
  companyId: string;
  status?: OrderStatus;
  partyId?: string;
  denier?: string;
  q?: string;
  first?: string;
  last?: string;
  beforeDate?: string;
  beforeId?: string;
  beforeValue?: OrderCursor["value"];
  edge?: "next" | "prev";
  sort?: OrderSortKey;
  direction?: "asc" | "desc";
};

function orderFilterParts(query: ListQuery) {
  const denier = query.denier?.toLowerCase();
  const sort = query.sort ?? "date";
  const direction = query.direction ?? "desc";
  const edge = query.edge ?? "next";
  const reverse = Boolean(
    query.beforeDate && query.beforeId && edge === "prev",
  );
  const partyName = sql`coalesce(${parties.name}, 'Unknown party')`;
  const sortColumn = {
    date: orders.date,
    party: sql`lower(${partyName})`,
    number: orders.number,
  }[sort];
  const statusLabel = sql<string>`case ${orders.status} when 'completed' then 'completed' when 'cancelled' then 'cancelled' else 'open' end`;
  const formattedDate = sql<string>`concat(${orders.date}, ' ', coalesce(date_format(${orders.date}, '%d/%m/%Y %d %b %Y'), ''))`;
  const words = registerWords(query.q);
  const base = and(
    eq(orders.companyId, query.companyId),
    isNull(orders.deletedAt),
    query.partyId ? eq(orders.partyId, query.partyId) : undefined,
    query.first ? gte(orders.date, query.first) : undefined,
    query.last ? lte(orders.date, query.last) : undefined,
    denier ? sql`lower(${orders.denier}) = ${denier}` : undefined,
    ...words.map((word) =>
      containsWord(
        word,
        orders.orderNo,
        partyName,
        orders.denier,
        colors.name,
        orders.notes,
        statusLabel,
        formattedDate,
      ),
    ),
  );
  const cursor = (() => {
    const { beforeDate, beforeId } = query;
    if (!beforeDate || !beforeId) return undefined;
    const value = sort === "date" ? beforeDate : (query.beforeValue ?? null);
    if (reverse) {
      const backwardTie =
        sort === "date"
          ? gt(orders.id, beforeId)
          : or(
              gt(orders.date, beforeDate),
              and(eq(orders.date, beforeDate), gt(orders.id, beforeId)),
            );
      return registerBefore(sortColumn, direction, value, backwardTie);
    }
    const forwardTie =
      sort === "date"
        ? lt(orders.id, beforeId)
        : or(
            lt(orders.date, beforeDate),
            and(eq(orders.date, beforeDate), lt(orders.id, beforeId)),
          );
    return registerAfter(sortColumn, direction, value, forwardTie);
  })();
  const orderBy = reverse
    ? [
        ...registerOrder(sortColumn, oppositeDirection(direction)),
        ...(sort === "date" ? [] : [asc(orders.date)]),
        asc(orders.id),
      ]
    : [
        ...registerOrder(sortColumn, direction),
        ...(sort === "date" ? [] : [desc(orders.date)]),
        desc(orders.id),
      ];
  return { sort, reverse, words, base, cursor, orderBy };
}

export async function listOrders(db: Database, query: ListQuery) {
  const { sort, reverse, words, base, cursor, orderBy } =
    orderFilterParts(query);
  const countsQuery = db
    .select({ status: orders.status, count: sql<number>`count(*)` })
    .from(orders)
    .$dynamic();
  const [counts, rows] = await Promise.all([
    (words.length
      ? countsQuery
          .leftJoin(parties, eq(parties.id, orders.partyId))
          .leftJoin(colors, eq(colors.id, orders.colorId))
      : countsQuery
    )
      .where(base)
      .groupBy(orders.status),
    db
      .select({
        order: orders,
        partyName: parties.name,
        colorName: colors.name,
        jobWorkerName: jobWorkerAlias.name,
      })
      .from(orders)
      .leftJoin(parties, eq(parties.id, orders.partyId))
      .leftJoin(colors, eq(colors.id, orders.colorId))
      .leftJoin(jobWorkerAlias, eq(jobWorkerAlias.id, orders.jobWorkerId))
      .where(
        and(
          base,
          query.status ? eq(orders.status, query.status) : undefined,
          cursor,
        ),
      )
      .orderBy(...orderBy)
      .limit(51),
  ]);
  const summary = {
    openCount: 0,
    completedCount: 0,
    cancelledCount: 0,
    totalMatching: 0,
  };
  for (const row of counts) {
    const count = Number(row.count);
    if (row.status === "open") summary.openCount = count;
    if (row.status === "completed") summary.completedCount = count;
    if (row.status === "cancelled") summary.cancelledCount = count;
    if (!query.status || query.status === row.status)
      summary.totalMatching += count;
  }
  const hasMore = rows.length > 50;
  const ordered = reverse ? rows.slice(0, 50).reverse() : rows.slice(0, 50);
  const result = ordered.map((item) =>
    presentOrderRecord(item.order, {
      partyName: item.partyName,
      colorName: item.colorName,
      jobWorkerName: item.jobWorkerName,
    }),
  );
  const makeCursor = (item: OrderRecord, cursorEdge?: "prev") => ({
    date: item.date,
    id: item.id,
    ...(sort === "date"
      ? {}
      : {
          value: sort === "number" ? item.number : item.partyName.toLowerCase(),
        }),
    ...(cursorEdge ? { edge: cursorEdge } : {}),
  });
  const first = result[0];
  const last = result.at(-1);
  return {
    orders: result,
    nextCursor:
      (reverse ? Boolean(last) : hasMore && Boolean(last)) && last
        ? makeCursor(last)
        : null,
    prevCursor:
      (reverse
        ? hasMore && Boolean(first)
        : Boolean(query.beforeId && first)) && first
        ? makeCursor(first, "prev")
        : null,
    summary,
  };
}

export async function checkDuplicateOrders(
  db: Database,
  query: { companyId: string; partyId: string; date: string; exclude?: string },
) {
  const rows = await db
    .select({
      orderId: orders.id,
      orderNo: orders.orderNo,
      date: orders.date,
      denier: orders.denier,
      colorId: orders.colorId,
      colorName: colors.name,
      status: orders.status,
    })
    .from(orders)
    .leftJoin(colors, eq(colors.id, orders.colorId))
    .where(
      and(
        eq(orders.companyId, query.companyId),
        eq(orders.partyId, query.partyId),
        eq(orders.date, query.date),
        isNull(orders.deletedAt),
        eq(orders.status, "open"),
      ),
    );
  return rows
    .filter((row) => row.orderId !== query.exclude)
    .map((row) => ({
      orderId: row.orderId,
      orderNo: row.orderNo,
      date: row.date,
      denier: row.denier,
      colorId: row.colorId,
      colorName: row.colorName ?? null,
      status: row.status as OrderStatus,
    }));
}

const activeOrder = notInArray(orders.status, ["cancelled", "completed"]);

/** One column of the board, read from the needs an order keeps on its row. */
function orderRowNeedsSql(need?: OrderRowNeed) {
  switch (need) {
    case "cancelled":
      return eq(orders.status, "cancelled");
    case "finished":
      return eq(orders.status, "completed");
    case "to_send":
      return and(activeOrder, eq(orders.needToSend, 1));
    case "at_worker":
      return and(activeOrder, eq(orders.needAtWorker, 1));
    case "ready":
      return and(activeOrder, eq(orders.needReady, 1));
    default:
      return activeOrder;
  }
}

const countWhere = (condition: SQL | undefined) =>
  sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(
    Number,
  );

/** How many orders the firm has, and how many of each need match the list. */
async function countOrderRows(
  db: Database,
  query: Pick<OrderRowRegisterQuery, "company" | "needs" | "q">,
  matching: SQL | undefined,
): Promise<OrderRowPage["summary"]> {
  const hasWords = registerWords(query.q).length > 0;
  const summaryBase = db
    .select({
      activeCount: countWhere(activeOrder),
      cancelledCount: countWhere(orderRowNeedsSql("cancelled")),
      finishedCount: countWhere(orderRowNeedsSql("finished")),
      toSendCount: countWhere(orderRowNeedsSql("to_send")),
      atWorkerCount: countWhere(orderRowNeedsSql("at_worker")),
      readyCount: countWhere(orderRowNeedsSql("ready")),
    })
    .from(orders)
    .$dynamic();
  const [totalRows, summaryRows] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)`.mapWith(Number),
        openTotal: countWhere(activeOrder),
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
    ).where(matching),
  ]);
  const summary = summaryRows[0] ?? {
    activeCount: 0,
    cancelledCount: 0,
    finishedCount: 0,
    toSendCount: 0,
    atWorkerCount: 0,
    readyCount: 0,
  };
  const count = {
    cancelled: summary.cancelledCount,
    finished: summary.finishedCount,
    to_send: summary.toSendCount,
    at_worker: summary.atWorkerCount,
    ready: summary.readyCount,
    all: summary.activeCount,
  }[query.needs ?? "all"];
  return {
    ...summary,
    total: totalRows[0]?.total ?? 0,
    openTotal: totalRows[0]?.openTotal ?? 0,
    count,
  };
}

/** Order board register (`GET /orders/rows`) with SQL stage filtering and paging. */
export async function listOrderRows(
  db: Database,
  query: Omit<OrderRowRegisterQuery, "cursor">,
  scope: string,
  cursor?: OrderRowCursor,
  /** Counts belong to the list itself, not to a form that offers its orders. */
  counted = true,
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

  const [rows, summary] = await Promise.all([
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
        ...progressFields,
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
    counted && !cursor ? countOrderRows(db, query, base) : null,
  ]);

  const page = rows.slice(0, rowPageSize);
  const last = page.at(-1);

  const items: OrderRowItem[] = page.map((row) => {
    const { progress, needs, stage } = orderProgressFromRow(row);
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
    summary,
  };
}
