import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  inArray,
  getTableColumns,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { ApiCode } from "@kataria-syntex/shared/errors";
import { orderRecordSchema } from "@kataria-syntex/shared/orders";
import type {
  OrderCursor,
  OrderEnvelope,
  OrderLinkedRecord,
  OrderOption,
  OrderProgress,
  OrderRecord,
  OrderSortKey,
} from "@kataria-syntex/shared/orders";
import {
  emptyOrderProgress,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import { roundKg } from "@kataria-syntex/shared/challan-core";
import {
  challanRecordSchema,
  type ChallanRecord,
} from "@kataria-syntex/shared/challan";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import {
  jobWorkRecordSchema,
  type JobWorkRecord,
} from "@kataria-syntex/shared/job-work-flow";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { computeOrderRowStage } from "@kataria-syntex/shared/flow-core";
import {
  colors,
  deliveryLines,
  jobWorkLotOrders,
  jobWorkLots,
  operationRecords,
  orderLines,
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
import { computeLineProgressAndWeighed } from "./job-work-flow";

export class OrderError extends Error {
  constructor(
    public readonly code: ApiCode,
    public readonly status: ContentfulStatusCode,
    public readonly field?: string,
  ) {
    super(code);
  }
}
type OrderRow = typeof orders.$inferSelect;
type OrderHydrationRow = OrderRow & { partyName?: string | null };

/**
 * Lines and party names read the same ids independently. A Drizzle query starts
 * only when it is awaited, so the caller decides whether the two reads run one
 * after another or together: a TiDB transaction over HTTP issues one statement
 * per round trip and rejects overlapping work, while a top-level read pays a
 * single round trip for both.
 */
async function hydrateOrdersWith(
  db: Db,
  rows: OrderHydrationRow[],
  read: <Lines, Parties>(
    lines: PromiseLike<Lines>,
    partyRows: PromiseLike<Parties>,
  ) => Promise<[Lines, Parties]>,
): Promise<OrderRecord[]> {
  if (!rows.length) return [];
  const missingPartyIds = [
    ...new Set(
      rows.filter((row) => !("partyName" in row)).map((row) => row.partyId),
    ),
  ];
  const [lines, partyRows] = await read(
    db
      .select({
        line: getTableColumns(orderLines),
        colorId: sql<string | null>`${colors.id}`.as("joined_color_id"),
        colorName: sql<string | null>`${colors.name}`.as("joined_color_name"),
        jobWorkerName: sql<string | null>`${parties.name}`.as(
          "joined_job_worker_name",
        ),
      })
      .from(orderLines)
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .leftJoin(parties, eq(parties.id, orderLines.jobWorkerId))
      .where(
        inArray(
          orderLines.orderId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(orderLines.position)),
    missingPartyIds.length
      ? db
          .select({ id: parties.id, name: parties.name })
          .from(parties)
          .where(inArray(parties.id, missingPartyIds))
      : Promise.resolve<{ id: string; name: string }[]>([]),
  );
  const partyMap = new Map(partyRows.map((party) => [party.id, party.name]));
  const linesByOrder = new Map<string, typeof lines>();
  for (const item of lines) {
    const group = linesByOrder.get(item.line.orderId) ?? [];
    group.push(item);
    linesByOrder.set(item.line.orderId, group);
  }
  return rows.map(({ createdBy: _createdBy, deletedAt: _deletedAt, ...row }) =>
    orderRecordSchema.parse({
      ...row,
      partyName:
        ("partyName" in row ? row.partyName : partyMap.get(row.partyId)) ??
        "Unknown party",
      lines: (linesByOrder.get(row.id) ?? []).map(
        ({ line, colorName, jobWorkerName }) => {
          return {
            id: line.id,
            position: line.position,
            denier: line.denier,
            colorId: line.colorId,
            colorName: colorName ?? null,
            jobWorkerId: line.jobWorkerId,
            jobWorkerName: jobWorkerName ?? null,
            targetKg: line.targetKg,
            targetCones: line.targetCones,
            status: line.status,
            statusReason: line.statusReason,
            statusChangedAt: line.statusChangedAt,
            finishedBy: line.finishedBy ?? null,
          };
        },
      ),
    }),
  );
}

/** In-transaction hydration: one statement at a time, as TiDB HTTP requires. */
export function hydrateOrders(
  db: Db,
  rows: OrderHydrationRow[],
): Promise<OrderRecord[]> {
  return hydrateOrdersWith(db, rows, async (lines, partyRows) => [
    await lines,
    await partyRows,
  ]);
}

/** Hydration outside a transaction: both reads share one round trip. */
function hydrateOrdersConcurrent(
  db: Database,
  rows: OrderHydrationRow[],
): Promise<OrderRecord[]> {
  return hydrateOrdersWith(db, rows, (lines, partyRows) =>
    Promise.all([lines, partyRows]),
  );
}

type LinkedOperation =
  | { kind: "challan"; record: ChallanRecord }
  | { kind: "job_work"; record: JobWorkRecord };

type OrderLink = {
  records: Map<string, LinkedOperation>;
  /** Dispatched totals summed from `delivery_lines` for this order. */
  dispatchedKg: number;
  dispatchedCones: number;
};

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

function addOwner(
  owners: Map<string, Set<string>>,
  key: string,
  owner: string,
) {
  const set = owners.get(key) ?? new Set<string>();
  set.add(owner);
  owners.set(key, set);
}

/**
 * Every non-deleted document an order traces: `job_work` records through
 * `job_work_lot_orders` + `job_work_lots`, and delivery challans through
 * `delivery_lines`, each record counted once per order.
 */
async function readOrderLinks(
  db: Database,
  companyId: string,
  orderIds: readonly string[],
): Promise<Map<string, OrderLink>> {
  const links = new Map<string, OrderLink>(
    orderIds.map((id) => [
      id,
      {
        records: new Map(),
        dispatchedKg: 0,
        dispatchedCones: 0,
      },
    ]),
  );
  if (!orderIds.length) return links;

  const attach = (
    orderId: string,
    id: string,
    item: LinkedOperation | null,
  ) => {
    if (!item) return false;
    const link = links.get(orderId);
    if (!link || link.records.has(id)) return false;
    link.records.set(id, item);
    return true;
  };

  const [jwLinks, deliveredRows] = await Promise.all([
    db
      .select({
        orderId: jobWorkLotOrders.orderId,
        recordId: jobWorkLots.recordId,
      })
      .from(jobWorkLotOrders)
      .innerJoin(jobWorkLots, eq(jobWorkLots.id, jobWorkLotOrders.lotId))
      .where(
        and(
          eq(jobWorkLots.companyId, companyId),
          isNull(jobWorkLots.deletedAt),
          inArray(jobWorkLotOrders.orderId, [...orderIds]),
        ),
      ),
    db
      .select({
        orderId: deliveryLines.orderId,
        recordId: deliveryLines.recordId,
        cones: deliveryLines.cones,
        netKg: deliveryLines.netKg,
      })
      .from(deliveryLines)
      .where(
        and(
          eq(deliveryLines.companyId, companyId),
          isNull(deliveryLines.deletedAt),
          inArray(deliveryLines.orderId, [...orderIds]),
        ),
      ),
  ]);

  const jwOrdersByRecord = new Map<string, Set<string>>();
  for (const row of jwLinks) {
    addOwner(jwOrdersByRecord, row.recordId, row.orderId);
  }
  const deliveryOrdersByRecord = new Map<string, Set<string>>();
  for (const row of deliveredRows) {
    if (!row.orderId) continue;
    const link = links.get(row.orderId);
    if (link) {
      link.dispatchedKg += row.netKg || 0;
      link.dispatchedCones += Math.round(row.cones ?? 0);
    }
    addOwner(deliveryOrdersByRecord, row.recordId, row.orderId);
  }

  const recordIds = [
    ...new Set([...jwOrdersByRecord.keys(), ...deliveryOrdersByRecord.keys()]),
  ];
  if (recordIds.length) {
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
    for (const row of opRows) {
      const item = decodeLinkedOperation(row.kind, row.data);
      if (!item) continue;
      const owners =
        item.kind === "job_work"
          ? jwOrdersByRecord.get(row.id)
          : deliveryOrdersByRecord.get(row.id);
      for (const orderId of owners ?? []) {
        attach(orderId, row.id, item);
      }
    }
  }
  return links;
}

async function orderProgressFor(
  db: Database,
  companyId: string,
  records: readonly OrderRecord[],
): Promise<Map<string, OrderProgress>> {
  if (!records.length) return new Map();
  const allLines = records.flatMap((record) =>
    record.lines.map((line) => ({
      id: line.id,
      status: line.status,
      targetCones: line.targetCones,
      targetKg: line.targetKg,
    })),
  );
  const [links, { progressMap: lineProgress }] = await Promise.all([
    readOrderLinks(
      db,
      companyId,
      records.map((record) => record.id),
    ),
    computeLineProgressAndWeighed(db, companyId, allLines),
  ]);
  return new Map(
    records.map((record) => {
      const progress = emptyOrderProgress();
      for (const line of record.lines) {
        progress.orderedKg += line.targetKg ?? 0;
        progress.orderedCones += line.targetCones ?? 0;
        const p = lineProgress.get(line.id);
        if (p) {
          progress.sentKg += p.sentKg;
          progress.sentCones += p.sentCones;
          progress.receivedKg += p.goodKg;
          progress.receivedCones += p.goodCones;
        }
      }
      const link = links.get(record.id);
      progress.dispatchedKg = link?.dispatchedKg ?? 0;
      progress.dispatchedCones = link?.dispatchedCones ?? 0;
      return [
        record.id,
        {
          orderedKg: roundKg(progress.orderedKg),
          orderedCones: Math.round(progress.orderedCones),
          sentKg: roundKg(progress.sentKg),
          sentCones: Math.round(progress.sentCones),
          receivedKg: roundKg(progress.receivedKg),
          receivedCones: Math.round(progress.receivedCones),
          dispatchedKg: roundKg(progress.dispatchedKg),
          dispatchedCones: Math.round(progress.dispatchedCones),
        },
      ];
    }),
  );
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
  const [row] = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.id, id),
        isNull(orders.deletedAt),
        companyId ? eq(orders.companyId, companyId) : undefined,
      ),
    )
    .limit(1);
  if (!row) throw new OrderError("not_found", 404);
  const [record] = await hydrateOrdersConcurrent(db, [row]);
  if (!record) throw new OrderError("not_found", 404);
  const [linksMap, { progressMap: lineProgressMap, weighedByLine }] =
    await Promise.all([
      readOrderLinks(db, row.companyId, [row.id]),
      computeLineProgressAndWeighed(
        db,
        row.companyId,
        record.lines.map((line) => ({
          id: line.id,
          status: line.status,
          targetCones: line.targetCones,
          targetKg: line.targetKg,
        })),
      ),
    ]);
  const link = linksMap.get(row.id);
  const linkedRecords = [...(link?.records ?? [])]
    .map(([recordId, item]) => linkedRecordOf(recordId, item))
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.number.localeCompare(a.number) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 500);
  const linesWithProgress = record.lines.map((line) => {
    const lineProgress = lineProgressMap.get(line.id);
    if (!lineProgress) return line;
    const weighed = weighedByLine.get(line.id);
    const weightDiffKg =
      weighed && weighed.hasBoth
        ? roundKg(weighed.sentKg - weighed.returnedKg)
        : null;
    return {
      ...line,
      progress: lineProgress,
      stage: computeOrderRowStage(line.status, lineProgress),
      weightDiffKg,
    };
  });
  const progress = emptyOrderProgress();
  for (const line of linesWithProgress) {
    progress.orderedKg += line.targetKg ?? 0;
    progress.orderedCones += line.targetCones ?? 0;
    if (line.progress) {
      progress.sentKg += line.progress.sentKg;
      progress.sentCones += line.progress.sentCones;
      progress.receivedKg += line.progress.goodKg;
      progress.receivedCones += line.progress.goodCones;
    }
  }
  progress.dispatchedKg = link?.dispatchedKg ?? 0;
  progress.dispatchedCones = link?.dispatchedCones ?? 0;
  return {
    order: {
      ...record,
      lines: linesWithProgress,
      progress: {
        orderedKg: roundKg(progress.orderedKg),
        orderedCones: Math.round(progress.orderedCones),
        sentKg: roundKg(progress.sentKg),
        sentCones: Math.round(progress.sentCones),
        receivedKg: roundKg(progress.receivedKg),
        receivedCones: Math.round(progress.receivedCones),
        dispatchedKg: roundKg(progress.dispatchedKg),
        dispatchedCones: Math.round(progress.dispatchedCones),
      },
    },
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
export async function listOrders(db: Database, query: ListQuery) {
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
    denier
      ? exists(
          db
            .select({ id: orderLines.id })
            .from(orderLines)
            .where(
              and(
                eq(orderLines.orderId, orders.id),
                sql`LOWER(${orderLines.denier}) = ${denier}`,
              ),
            ),
        )
      : undefined,
    ...words.map((word) =>
      or(
        containsWord(
          word,
          sql`concat('ord-', ${orders.number})`,
          partyName,
          orders.notes,
          statusLabel,
          formattedDate,
          formattedDue,
        ),
        exists(
          db
            .select({ id: orderLines.id })
            .from(orderLines)
            .leftJoin(colors, eq(colors.id, orderLines.colorId))
            .where(
              and(
                eq(orderLines.orderId, orders.id),
                containsWord(word, orderLines.denier, colors.name),
              ),
            ),
        ),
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
  const countsQuery = db
    .select({ status: orders.status, count: sql<number>`count(*)` })
    .from(orders)
    .$dynamic();
  const [counts, rows] = await Promise.all([
    (words.length
      ? countsQuery.leftJoin(parties, eq(parties.id, orders.partyId))
      : countsQuery
    )
      .where(base)
      .groupBy(orders.status),
    db
      .select({ ...getTableColumns(orders), partyName: parties.name })
      .from(orders)
      .leftJoin(parties, eq(parties.id, orders.partyId))
      .where(
        and(
          base,
          query.status ? eq(orders.status, query.status) : undefined,
          cursor,
        ),
      )
      .orderBy(
        ...(reverse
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
            ]),
      )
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
  const hydrated = await hydrateOrdersConcurrent(db, ordered);
  const progress = await orderProgressFor(db, query.companyId, hydrated);
  const result = hydrated.map((item) => ({
    ...item,
    progress: progress.get(item.id) ?? emptyOrderProgress(),
  }));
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

/**
 * Picker reads keep register filtering and cursor semantics without hydrating
 * full records or discovering downstream operations. Position zero is the
 * first line written and restored by the order actions.
 */
export async function listOrderOptions(db: Database, query: ListQuery) {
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
  const base = and(
    eq(orders.companyId, query.companyId),
    isNull(orders.deletedAt),
    query.partyId ? eq(orders.partyId, query.partyId) : undefined,
    denier
      ? exists(
          db
            .select({ id: orderLines.id })
            .from(orderLines)
            .where(
              and(
                eq(orderLines.orderId, orders.id),
                sql`LOWER(${orderLines.denier}) = ${denier}`,
              ),
            ),
        )
      : undefined,
    ...registerWords(query.q).map((word) =>
      or(
        containsWord(
          word,
          sql`concat('ord-', ${orders.number})`,
          partyName,
          orders.notes,
          statusLabel,
          formattedDate,
          formattedDue,
        ),
        exists(
          db
            .select({ id: orderLines.id })
            .from(orderLines)
            .leftJoin(colors, eq(colors.id, orderLines.colorId))
            .where(
              and(
                eq(orderLines.orderId, orders.id),
                containsWord(word, orderLines.denier, colors.name),
              ),
            ),
        ),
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
  const rows = await db
    .select({
      id: orders.id,
      number: orders.number,
      date: orders.date,
      dueDate: orders.dueDate,
      partyId: orders.partyId,
      partyName: parties.name,
      firstLineDenier: orderLines.denier,
      firstLineColorId: orderLines.colorId,
    })
    .from(orders)
    .leftJoin(parties, eq(parties.id, orders.partyId))
    .leftJoin(
      orderLines,
      and(eq(orderLines.orderId, orders.id), eq(orderLines.position, 0)),
    )
    .where(
      and(
        base,
        query.status ? eq(orders.status, query.status) : undefined,
        cursor,
      ),
    )
    .orderBy(
      ...(reverse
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
          ]),
    )
    .limit(51);
  const hasMore = rows.length > 50;
  const ordered = reverse ? rows.slice(0, 50).reverse() : rows.slice(0, 50);
  const result: (OrderOption & Pick<OrderRecord, "date" | "dueDate">)[] =
    ordered.map((item) => ({
      id: item.id,
      number: item.number,
      date: item.date,
      dueDate: item.dueDate,
      partyId: item.partyId,
      partyName: item.partyName ?? "Unknown party",
      firstLine:
        item.firstLineDenier === null
          ? null
          : {
              denier: item.firstLineDenier,
              colorId: item.firstLineColorId,
            },
    }));
  const makeCursor = (
    item: OrderOption & Pick<OrderRecord, "date" | "dueDate">,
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
    orders: result.map(({ date: _date, dueDate: _dueDate, ...item }) => item),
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
    .select({ ...getTableColumns(orders), partyName: parties.name })
    .from(orders)
    .leftJoin(parties, eq(parties.id, orders.partyId))
    .where(
      and(
        eq(orders.companyId, query.companyId),
        eq(orders.partyId, query.partyId),
        eq(orders.date, query.date),
        isNull(orders.deletedAt),
        eq(orders.status, "open"),
      ),
    );
  const records = await hydrateOrdersConcurrent(
    db,
    rows.filter((row) => row.id !== query.exclude),
  );
  return records.flatMap((order) =>
    order.lines
      .filter((line) => line.status === "open")
      .map((line) => ({
        orderId: order.id,
        orderNumber: order.number,
        date: order.date,
        denier: line.denier,
        colorId: line.colorId,
        colorName: line.colorName,
        status: line.status,
      })),
  );
}
