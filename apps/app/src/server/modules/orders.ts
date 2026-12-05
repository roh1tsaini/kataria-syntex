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
  OrderRecord,
  OrderSortKey,
} from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import { alias } from "drizzle-orm/mysql-core";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { colors, orderLines, orders, parties } from "../db/schema";
import type { Database, Db } from "../lib/db";
import {
  containsWord,
  oppositeDirection,
  registerAfter,
  registerBefore,
  registerOrder,
  registerWords,
} from "../lib/register-read";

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
  const colorParty = alias(parties, "color_party");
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
        colorCode: sql<string | null>`${colors.code}`.as("joined_color_code"),
        colorPartyId: sql<string | null>`${colors.partyId}`.as(
          "joined_color_party_id",
        ),
        colorPartyName: sql<string | null>`${colorParty.name}`.as(
          "joined_color_party_name",
        ),
      })
      .from(orderLines)
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .leftJoin(colorParty, eq(colorParty.id, colors.partyId))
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
        ({ line, colorName, colorCode, colorPartyId, colorPartyName }) => {
          return {
            id: line.id,
            position: line.position,
            denier: line.denier,
            colorId: line.colorId,
            colorName: colorName ?? null,
            colorCode: colorCode ?? null,
            colorPartyId: colorPartyId ?? null,
            colorPartyName: colorPartyId ? (colorPartyName ?? null) : null,
            targetKg: line.targetKg,
            targetCones: line.targetCones,
            notes: line.notes,
            status: line.status,
            statusReason: line.statusReason,
            statusChangedAt: line.statusChangedAt,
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
export function hydrateOrdersConcurrent(
  db: Database,
  rows: OrderHydrationRow[],
): Promise<OrderRecord[]> {
  return hydrateOrdersWith(db, rows, (lines, partyRows) =>
    Promise.all([lines, partyRows]),
  );
}

export async function getOrder(
  db: Database,
  id: string,
  companyId?: string,
): Promise<OrderRecord> {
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
  return record;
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
  const colorParty = alias(parties, "search_color_party");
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
          orders.partyReference,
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
            .leftJoin(colorParty, eq(colorParty.id, colors.partyId))
            .where(
              and(
                eq(orderLines.orderId, orders.id),
                containsWord(
                  word,
                  orderLines.denier,
                  orderLines.notes,
                  colors.name,
                  colors.code,
                  colorParty.name,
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
  const result = await hydrateOrdersConcurrent(db, ordered);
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
