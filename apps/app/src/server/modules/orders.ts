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
import {
  packingTotals,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  challanRecordSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ChallanRecord,
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  colors,
  operationBatchAllocations,
  operationRecords,
  orderLines,
  orders,
  packingBoxLinks,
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
import {
  allocateReceiveCredits,
  hydrateJobWorkSends,
  type JobWorkSendCredit,
} from "./job-work";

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
      })
      .from(orderLines)
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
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
      lines: (linesByOrder.get(row.id) ?? []).map(({ line, colorName }) => {
        return {
          id: line.id,
          position: line.position,
          denier: line.denier,
          colorId: line.colorId,
          colorName: colorName ?? null,
          targetKg: line.targetKg,
          targetCones: line.targetCones,
          notes: line.notes,
          status: line.status,
          statusReason: line.statusReason,
          statusChangedAt: line.statusChangedAt,
        };
      }),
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
export function hydrateOrdersConcurrent(
  db: Database,
  rows: OrderHydrationRow[],
): Promise<OrderRecord[]> {
  return hydrateOrdersWith(db, rows, (lines, partyRows) =>
    Promise.all([lines, partyRows]),
  );
}

type LinkedOperation =
  | { kind: "packing"; record: PackingRecord }
  | { kind: "challan"; record: ChallanRecord }
  | { kind: "job_work_send"; record: JobWorkSendRecord }
  | { kind: "job_work_receive"; record: JobWorkReceiveRecord };

type OrderLink = {
  records: Map<string, LinkedOperation>;
  batches: Set<string>;
  sends: Set<string>;
  receives: Set<string>;
  /** Per-send receive credits, so a shared receive is never counted whole
   * by every order its sends belong to. */
  sendCredits: Map<string, JobWorkSendCredit>;
};

const orderIdExpression = sql<
  string | null
>`json_unquote(json_extract(${operationRecords.data}, '$.orderId'))`;
const orderIdField = sql<
  string | null
>`json_unquote(json_extract(${operationRecords.data}, '$.orderId'))`.as(
  "order_id",
);
const sourceReceiveExpression = sql<
  string | null
>`json_unquote(json_extract(${operationRecords.data}, '$.sourceReceiveId'))`;
const sourceReceiveField = sql<
  string | null
>`json_unquote(json_extract(${operationRecords.data}, '$.sourceReceiveId'))`.as(
  "source_receive_id",
);
const sendLinkIdsField = sql<
  string | null
>`cast(json_extract(${operationRecords.data}, '$.sendLinks[*].sendId) as char)`.as(
  "send_ids",
);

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
  if (kind === "packing") {
    const record = packingRecordSchema.safeParse(parsed);
    return record.success ? { kind, record: record.data } : null;
  }
  if (kind === "challan") {
    const record = challanRecordSchema.safeParse(parsed);
    if (!record.success || record.data.challanType === "custom") return null;
    return { kind, record: record.data };
  }
  if (kind === "job_work_send") {
    const record = jobWorkSendRecordSchema.safeParse(parsed);
    return record.success ? { kind, record: record.data } : null;
  }
  if (kind === "job_work_receive") {
    const record = jobWorkReceiveRecordSchema.safeParse(parsed);
    return record.success ? { kind, record: record.data } : null;
  }
  return null;
}

/** Packed boxes a record consumed, or the batches a document produced. */
function linkedBatchIds(item: LinkedOperation): string[] {
  if (item.kind === "packing")
    return item.record.boxes
      .filter((box) => !box.isReject)
      .map((box) => box.batchId);
  if (item.kind === "job_work_receive")
    return item.record.rows.flatMap((row) =>
      row.batchId ? [row.batchId] : [],
    );
  return item.record.rows.flatMap((row) =>
    row.sourceBatchId ? [row.sourceBatchId] : [],
  );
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
 * Every non-deleted document an order traces, directly by its stored order
 * link and then through the boxes and send links that connect the documents.
 * The expansion stops after three rounds because a longer chain would have to
 * revisit a document already found.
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
        batches: new Set(),
        sends: new Set(),
        receives: new Set(),
        sendCredits: new Map(),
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

  const direct = await db
    .select({
      id: operationRecords.id,
      kind: operationRecords.kind,
      orderId: orderIdField,
      data: operationRecords.data,
    })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.companyId, companyId),
        isNull(operationRecords.deletedAt),
        inArray(orderIdExpression, [...orderIds]),
      ),
    );
  for (const row of direct) {
    if (!row.orderId) continue;
    attach(row.orderId, row.id, decodeLinkedOperation(row.kind, row.data));
  }

  for (let round = 0; round < 3; round++) {
    const batchOwners = new Map<string, Set<string>>();
    const sendOwners = new Map<string, Set<string>>();
    const receiveOwners = new Map<string, Set<string>>();
    for (const [orderId, link] of links) {
      for (const [recordId, item] of link.records) {
        if (item.kind === "job_work_send") {
          if (!link.sends.has(recordId)) {
            link.sends.add(recordId);
            addOwner(sendOwners, recordId, orderId);
          }
        } else if (
          item.kind === "job_work_receive" &&
          !link.receives.has(recordId)
        ) {
          link.receives.add(recordId);
          addOwner(receiveOwners, recordId, orderId);
        }
        for (const batchId of linkedBatchIds(item)) {
          if (link.batches.has(batchId)) continue;
          link.batches.add(batchId);
          addOwner(batchOwners, batchId, orderId);
        }
      }
    }
    const batchIds = [...batchOwners.keys()];
    const sendIds = [...sendOwners.keys()];
    const receiveIds = [...receiveOwners.keys()];
    if (!batchIds.length && !sendIds.length && !receiveIds.length) break;

    const discovered = new Map<string, Set<string>>();
    const discover = (recordId: string, owners: Set<string> | undefined) => {
      if (!owners) return;
      for (const owner of owners) addOwner(discovered, recordId, owner);
    };
    const [allocations, boxLinks, receives, packings] = await Promise.all([
      batchIds.length
        ? db
            .select({
              batchId: operationBatchAllocations.batchId,
              recordId: operationBatchAllocations.recordId,
            })
            .from(operationBatchAllocations)
            .where(inArray(operationBatchAllocations.batchId, batchIds))
        : Promise.resolve([]),
      batchIds.length
        ? db
            .select({
              batchId: packingBoxLinks.batchId,
              packingId: packingBoxLinks.packingId,
            })
            .from(packingBoxLinks)
            .where(inArray(packingBoxLinks.batchId, batchIds))
        : Promise.resolve([]),
      sendIds.length
        ? db
            .select({ id: operationRecords.id, sendIds: sendLinkIdsField })
            .from(operationRecords)
            .where(
              and(
                eq(operationRecords.companyId, companyId),
                eq(operationRecords.kind, "job_work_receive"),
                isNull(operationRecords.deletedAt),
                or(
                  ...sendIds.map(
                    (sendId) =>
                      sql`json_contains(json_extract(${operationRecords.data}, '$.sendLinks[*].sendId'), json_quote(${sendId}))`,
                  ),
                ),
              ),
            )
        : Promise.resolve([]),
      receiveIds.length
        ? db
            .select({ id: operationRecords.id, receiveId: sourceReceiveField })
            .from(operationRecords)
            .where(
              and(
                eq(operationRecords.companyId, companyId),
                eq(operationRecords.kind, "packing"),
                isNull(operationRecords.deletedAt),
                inArray(sourceReceiveExpression, receiveIds),
              ),
            )
        : Promise.resolve([]),
    ]);
    for (const row of allocations)
      discover(row.recordId, batchOwners.get(row.batchId));
    for (const row of boxLinks)
      discover(row.packingId, batchOwners.get(row.batchId));
    for (const row of receives) {
      let ids: unknown = [];
      try {
        ids = JSON.parse(row.sendIds ?? "[]");
      } catch {
        ids = [];
      }
      if (!Array.isArray(ids)) continue;
      for (const sendId of ids)
        if (typeof sendId === "string")
          discover(row.id, sendOwners.get(sendId));
    }
    for (const row of packings)
      if (row.receiveId) discover(row.id, receiveOwners.get(row.receiveId));

    if (!discovered.size) break;
    const rows = await db
      .select({
        id: operationRecords.id,
        kind: operationRecords.kind,
        data: operationRecords.data,
      })
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.companyId, companyId),
          isNull(operationRecords.deletedAt),
          inArray(operationRecords.id, [...discovered.keys()]),
        ),
      );
    for (const row of rows) {
      const item = decodeLinkedOperation(row.kind, row.data);
      for (const owner of discovered.get(row.id) ?? [])
        attach(owner, row.id, item);
    }
  }

  // Hydrate sends and split shared receives so no order counts a receive
  // whole when its sends share that receive with another order.
  const allSends = new Map<string, JobWorkSendRecord>();
  const allReceives = new Map<string, JobWorkReceiveRecord>();
  for (const link of links.values()) {
    for (const [id, item] of link.records) {
      if (item.kind === "job_work_send") allSends.set(id, item.record);
      else if (item.kind === "job_work_receive")
        allReceives.set(id, item.record);
    }
  }
  if (allSends.size) {
    const hydrated = await hydrateJobWorkSends(db, [...allSends.values()]);
    const hydratedById = new Map(hydrated.map((send) => [send.id, send]));
    const credits = allocateReceiveCredits(hydrated, [...allReceives.values()]);
    for (const link of links.values()) {
      for (const [id, item] of link.records) {
        if (item.kind !== "job_work_send") continue;
        const updated = hydratedById.get(id);
        if (updated)
          link.records.set(id, { kind: "job_work_send", record: updated });
        const credit = credits.get(id);
        if (credit) link.sendCredits.set(id, credit);
      }
    }
  }
  return links;
}

function progressOf(
  record: OrderRecord,
  link: OrderLink | undefined,
): OrderProgress {
  const progress = emptyOrderProgress();
  for (const line of record.lines) {
    progress.orderedKg += line.targetKg ?? 0;
    progress.orderedCones += line.targetCones ?? 0;
  }
  for (const item of link?.records.values() ?? []) {
    if (item.kind === "job_work_send") {
      progress.sentKg += item.record.totalNetKg;
      progress.sentCones += item.record.totalCones;
      // The send's credited share of its receives, not the full receive.
      const credit = link?.sendCredits.get(item.record.id);
      if (credit) {
        progress.receivedKg += credit.receivedGoodKg;
        progress.receivedCones += credit.receivedCones;
      }
    } else if (item.kind === "job_work_receive") {
      // Only a receive with no send links counts here in full; one linked to
      // sends is already counted through each send's credit above.
      if (item.record.sendLinks.length) continue;
      progress.receivedKg += item.record.totalGoodKg ?? item.record.totalNetKg;
      progress.receivedCones += item.record.totalCones;
    } else if (item.kind === "packing") {
      const packed = packingTotals(
        item.record.boxes,
        item.record.tubeGrams,
        item.record.boxGrams,
      );
      progress.packedKg += packed.totalNetKg;
      progress.packedCones += packed.totalCones;
    } else if (item.record.challanType === "delivery") {
      // Custom challans are standalone and never count as dispatched.
      progress.dispatchedKg += item.record.totalNetKg;
      progress.dispatchedCones += item.record.totalCones;
    }
  }
  return {
    orderedKg: roundKg3(progress.orderedKg),
    orderedCones: Math.round(progress.orderedCones),
    sentKg: roundKg3(progress.sentKg),
    sentCones: Math.round(progress.sentCones),
    receivedKg: roundKg3(progress.receivedKg),
    receivedCones: Math.round(progress.receivedCones),
    packedKg: roundKg3(progress.packedKg),
    packedCones: Math.round(progress.packedCones),
    dispatchedKg: roundKg3(progress.dispatchedKg),
    dispatchedCones: Math.round(progress.dispatchedCones),
  };
}

export async function orderProgressFor(
  db: Database,
  companyId: string,
  records: readonly OrderRecord[],
): Promise<Map<string, OrderProgress>> {
  const links = await readOrderLinks(
    db,
    companyId,
    records.map((record) => record.id),
  );
  return new Map(
    records.map((record) => [
      record.id,
      progressOf(record, links.get(record.id)),
    ]),
  );
}

function linkedRecordOf(id: string, item: LinkedOperation): OrderLinkedRecord {
  const base = {
    id,
    date: item.record.date,
    cones: Math.max(0, Math.round(item.record.totalCones)),
  };
  if (item.kind === "packing") {
    const packed = packingTotals(
      item.record.boxes,
      item.record.tubeGrams,
      item.record.boxGrams,
    );
    return {
      ...base,
      cones: Math.max(0, Math.round(packed.totalCones)),
      kind: "packing",
      number: item.record.lotNo || "Packing entry",
      partyName: item.record.customerName || "",
      netKg: roundKg3(Math.max(0, packed.totalNetKg)),
      status: null,
    };
  }
  if (item.kind === "job_work_send")
    return {
      ...base,
      kind: "job_work_send",
      number: item.record.sendNo,
      partyName: item.record.jobWorkerName,
      netKg: roundKg3(Math.max(0, item.record.totalNetKg)),
      status: item.record.pendingStatus ?? null,
    };
  if (item.kind === "job_work_receive")
    return {
      ...base,
      kind: "job_work_receive",
      number: item.record.receiveNo,
      partyName: item.record.jobWorkerName,
      netKg: roundKg3(Math.max(0, item.record.totalGoodKg)),
      status: item.record.alreadyPacked ? "Already packed" : "Received",
    };
  return {
    ...base,
    kind: "challan",
    number: item.record.challanNo,
    partyName: item.record.partyName,
    netKg: roundKg3(Math.max(0, item.record.totalNetKg)),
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
  const link = (await readOrderLinks(db, row.companyId, [row.id])).get(row.id);
  const linkedRecords = [...(link?.records ?? [])]
    .map(([recordId, item]) => linkedRecordOf(recordId, item))
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.number.localeCompare(a.number) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 500);
  return {
    order: { ...record, progress: progressOf(record, link) },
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
  const statusLabel = sql<string>`case ${orders.status} when 'in_progress' then 'in progress' when 'completed' then 'completed' when 'cancelled' then 'cancelled' else 'open' end`;
  const formattedDate = sql<string>`concat(${orders.date}, ' ', coalesce(date_format(${orders.date}, '%e %b %Y'), ''))`;
  const formattedDue = sql<string>`concat(coalesce(${orders.dueDate}, ''), ' ', coalesce(date_format(${orders.dueDate}, '%e %b %Y'), ''))`;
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
                containsWord(
                  word,
                  orderLines.denier,
                  orderLines.notes,
                  colors.name,
                ),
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
  const [counts, rows] = await Promise.all([
    db
      .select({ status: orders.status, count: sql<number>`count(*)` })
      .from(orders)
      .leftJoin(parties, eq(parties.id, orders.partyId))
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
    inProgressCount: 0,
    completedCount: 0,
    cancelledCount: 0,
    totalMatching: 0,
  };
  for (const row of counts) {
    const count = Number(row.count);
    if (row.status === "open") summary.openCount = count;
    if (row.status === "in_progress") summary.inProgressCount = count;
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
  const statusLabel = sql<string>`case ${orders.status} when 'in_progress' then 'in progress' when 'completed' then 'completed' when 'cancelled' then 'cancelled' else 'open' end`;
  const formattedDate = sql<string>`concat(${orders.date}, ' ', coalesce(date_format(${orders.date}, '%e %b %Y'), ''))`;
  const formattedDue = sql<string>`concat(coalesce(${orders.dueDate}, ''), ' ', coalesce(date_format(${orders.dueDate}, '%e %b %Y'), ''))`;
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
                containsWord(
                  word,
                  orderLines.denier,
                  orderLines.notes,
                  colors.name,
                ),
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
        or(eq(orders.status, "open"), eq(orders.status, "in_progress")),
      ),
    );
  const records = await hydrateOrdersConcurrent(
    db,
    rows.filter((row) => row.id !== query.exclude),
  );
  return records.flatMap((order) =>
    order.lines
      .filter((line) => line.status === "open" || line.status === "in_progress")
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
