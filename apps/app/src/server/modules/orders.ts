import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import type { ApiCode } from "@kataria-syntex/shared/errors";
import { formatOperationNumber } from "@kataria-syntex/shared/challan-core";
import {
  challanRecordSchema,
  type ChallanRecord,
} from "@kataria-syntex/shared/challan";
import {
  NO_CHALLAN_LABEL,
  computeOrderRowStage,
  orderRowNeeds,
  type OrderRowNeeds,
  type OrderRowProgress,
  type OrderRowStage,
} from "@kataria-syntex/shared/flow-core";
import { indiaToday } from "@kataria-syntex/shared/india-time";
import {
  jobWorkRecordSchema,
  type JobWorkRecord,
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
  type OrderOption,
  type OrderRecord,
  type OrderSortKey,
} from "@kataria-syntex/shared/orders";
import { roundKg } from "@kataria-syntex/shared/weight";
import type { ContentfulStatusCode } from "hono/utils/http-status";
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
  registerAfter,
  registerBefore,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { ORDER_COUNTER, counterYear, readSeriesCounter } from "./flow-counters";

export class OrderError extends Error {
  constructor(
    public readonly code: ApiCode,
    public readonly status: ContentfulStatusCode,
    public readonly field?: string,
  ) {
    super(code);
  }
}

export type OrderRow = typeof orders.$inferSelect;
const jobWorkerAlias = alias(parties, "job_worker");

export function emptyOrderRowProgress(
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

/** Reads the progress, needs and stage stored directly on an `orders` row. */
export function orderProgressFromRow(row: {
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
  weighedSentKg: number | null;
  weighedReturnedKg: number | null;
  counted: number;
  hasReturn: number;
  hasOpenLot: number;
}): {
  progress: OrderRowProgress;
  needs: OrderRowNeeds;
  stage: OrderRowStage;
  weightDiffKg: number | null;
} {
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
  const weightDiffKg =
    row.weighedSentKg !== null && row.weighedReturnedKg !== null
      ? roundKg(row.weighedSentKg - row.weighedReturnedKg)
      : null;
  return {
    progress,
    needs: orderRowNeeds(row.status, progress),
    stage: computeOrderRowStage(row.status, progress),
    weightDiffKg,
  };
}

function presentOrderRecord(
  row: OrderRow,
  names: {
    partyName: string | null;
    colorName: string | null;
    jobWorkerName: string | null;
  },
  includeProgress: boolean,
): OrderRecord {
  const extra = includeProgress ? orderProgressFromRow(row) : null;
  return orderRecordSchema.parse({
    id: row.id,
    companyId: row.companyId,
    orderNo: row.orderNo,
    number: row.number,
    date: row.date,
    dueDate: row.dueDate,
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
    ...(extra
      ? {
          progress: extra.progress,
          stage: extra.stage,
          weightDiffKg: extra.weightDiffKg,
        }
      : {}),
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
    presentOrderRecord(
      row,
      {
        partyName: partyMap.get(row.partyId) ?? null,
        colorName: row.colorId ? (colorMap.get(row.colorId) ?? null) : null,
        jobWorkerName: row.jobWorkerId
          ? (partyMap.get(row.jobWorkerId) ?? null)
          : null,
      },
      true,
    ),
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

type LinkedOperation =
  | { kind: "challan"; record: ChallanRecord }
  | { kind: "job_work"; record: JobWorkRecord };

function decodeLinkedOperation(
  kind: string,
  data: string,
): LinkedOperation | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (kind === "challan") {
    const record = challanRecordSchema.safeParse(parsed);
    if (!record.success || record.data.challanType === "custom") return null;
    return { kind, record: record.data };
  }
  if (kind === "job_work") {
    const record = jobWorkRecordSchema.safeParse(parsed);
    return record.success ? { kind, record: record.data } : null;
  }
  return null;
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
      id: operationRecords.id,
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
  const items: OrderLinkedRecord[] = [];
  for (const row of opRows) {
    const item = decodeLinkedOperation(row.kind, row.data);
    if (!item) continue;
    items.push(linkedRecordOf(row.id, item));
  }
  return items
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.number.localeCompare(a.number) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 500);
}

function linkedRecordOf(id: string, item: LinkedOperation): OrderLinkedRecord {
  if (item.kind === "job_work") {
    const noChallan = !item.record.makeChallan || !item.record.challanNo;
    return {
      kind: "job_work",
      id,
      date: item.record.date,
      number: noChallan
        ? NO_CHALLAN_LABEL
        : (item.record.challanNo ?? NO_CHALLAN_LABEL),
      partyName: item.record.jobWorkerName,
      netKg: roundKg(Math.max(0, item.record.totalNetKg ?? 0)),
      cones:
        item.record.totalCones !== null
          ? Math.max(0, Math.round(item.record.totalCones))
          : null,
      status: noChallan ? NO_CHALLAN_LABEL : "Out",
    };
  }
  return {
    kind: "challan",
    id,
    date: item.record.date,
    cones: Math.max(0, Math.round(item.record.totalCones)),
    number: item.record.challanNo,
    partyName: item.record.partyName,
    netKg: roundKg(Math.max(0, item.record.totalNetKg)),
    status: item.record.challanType,
  };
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
    order: presentOrderRecord(
      joined.order,
      {
        partyName: joined.partyName,
        colorName: joined.colorName,
        jobWorkerName: joined.jobWorkerName,
      },
      true,
    ),
    linkedRecords,
  };
}

type ListQuery = {
  companyId: string;
  status?: OrderStatus;
  partyId?: string;
  denier?: string;
  q?: string;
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
    due: orders.dueDate,
    party: sql`lower(${partyName})`,
    number: orders.number,
  }[sort];
  const statusLabel = sql<string>`case ${orders.status} when 'completed' then 'completed' when 'cancelled' then 'cancelled' else 'open' end`;
  const formattedDate = sql<string>`concat(${orders.date}, ' ', coalesce(date_format(${orders.date}, '%d/%m/%Y'), ''))`;
  const formattedDue = sql<string>`concat(coalesce(${orders.dueDate}, ''), ' ', coalesce(date_format(${orders.dueDate}, '%d/%m/%Y'), ''))`;
  const words = registerWords(query.q);
  const base = and(
    eq(orders.companyId, query.companyId),
    isNull(orders.deletedAt),
    query.partyId ? eq(orders.partyId, query.partyId) : undefined,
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
        formattedDue,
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
      return registerBefore(
        sortColumn,
        direction,
        value,
        backwardTie,
        sort === "due",
      );
    }
    const forwardTie =
      sort === "date"
        ? lt(orders.id, beforeId)
        : or(
            lt(orders.date, beforeDate),
            and(eq(orders.date, beforeDate), lt(orders.id, beforeId)),
          );
    return registerAfter(
      sortColumn,
      direction,
      value,
      forwardTie,
      sort === "due",
    );
  })();
  const orderBy = reverse
    ? [
        ...(sort === "due" ? [desc(isNull(sortColumn))] : []),
        ...registerOrder(sortColumn, oppositeDirection(direction), false),
        ...(sort === "date" ? [] : [asc(orders.date)]),
        asc(orders.id),
      ]
    : [
        ...registerOrder(sortColumn, direction, sort === "due"),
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
    presentOrderRecord(
      item.order,
      {
        partyName: item.partyName,
        colorName: item.colorName,
        jobWorkerName: item.jobWorkerName,
      },
      true,
    ),
  );
  const makeCursor = (item: OrderRecord, cursorEdge?: "prev") => ({
    date: item.date,
    id: item.id,
    ...(sort === "date"
      ? {}
      : {
          value:
            sort === "due"
              ? item.dueDate
              : sort === "number"
                ? item.number
                : item.partyName.toLowerCase(),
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

/** Slim picker read with register filtering and cursor semantics in one query. */
export async function listOrderOptions(db: Database, query: ListQuery) {
  const { sort, reverse, base, cursor, orderBy } = orderFilterParts(query);
  const rows = await db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      number: orders.number,
      date: orders.date,
      dueDate: orders.dueDate,
      partyId: orders.partyId,
      partyName: parties.name,
      denier: orders.denier,
      colorId: orders.colorId,
      colorName: colors.name,
    })
    .from(orders)
    .leftJoin(parties, eq(parties.id, orders.partyId))
    .leftJoin(colors, eq(colors.id, orders.colorId))
    .where(
      and(
        base,
        query.status ? eq(orders.status, query.status) : undefined,
        cursor,
      ),
    )
    .orderBy(...orderBy)
    .limit(51);
  const hasMore = rows.length > 50;
  const ordered = reverse ? rows.slice(0, 50).reverse() : rows.slice(0, 50);
  const result: (OrderOption &
    Pick<OrderRecord, "date" | "dueDate" | "number">)[] = ordered.map(
    (item) => ({
      id: item.id,
      orderNo: item.orderNo,
      number: item.number,
      date: item.date,
      dueDate: item.dueDate,
      partyId: item.partyId,
      partyName: item.partyName ?? "Unknown party",
      denier: item.denier,
      colorId: item.colorId,
      colorName: item.colorName ?? null,
    }),
  );
  const makeCursor = (
    item: OrderOption & Pick<OrderRecord, "date" | "dueDate" | "number">,
    cursorEdge?: "prev",
  ) => ({
    date: item.date,
    id: item.id,
    ...(sort === "date"
      ? {}
      : {
          value:
            sort === "due"
              ? item.dueDate
              : sort === "number"
                ? item.number
                : item.partyName.toLowerCase(),
        }),
    ...(cursorEdge ? { edge: cursorEdge } : {}),
  });
  const first = result[0];
  const last = result.at(-1);
  return {
    orders: result.map(
      ({ date: _date, dueDate: _dueDate, number: _number, ...item }) => item,
    ),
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
