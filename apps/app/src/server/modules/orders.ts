import {
  and,
  asc,
  desc,
  eq,
  exists,
  inArray,
  getTableColumns,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import {
  orderRecordSchema,
  type ApiCode,
  type OrderRecord,
  type OrderStatus,
} from "@kataria-syntex/shared";
import { alias } from "drizzle-orm/mysql-core";
import type { SQLWrapper } from "drizzle-orm";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { colors, orderLines, orders, parties } from "../db/schema";
import type { Db } from "../lib/db";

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

export async function hydrateOrders(
  db: Db,
  rows: (OrderRow & { partyName?: string | null })[],
): Promise<OrderRecord[]> {
  if (!rows.length) return [];
  const colorParty = alias(parties, "color_party");
  const lines = await db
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
    .orderBy(asc(orderLines.position));
  const missingPartyIds = [
    ...new Set(
      rows.filter((row) => !("partyName" in row)).map((row) => row.partyId),
    ),
  ];
  const partyRows = missingPartyIds.length
    ? await db
        .select()
        .from(parties)
        .where(inArray(parties.id, missingPartyIds))
    : [];
  const partyMap = new Map(partyRows.map((party) => [party.id, party.name]));
  return rows.map(({ createdBy: _createdBy, deletedAt: _deletedAt, ...row }) =>
    orderRecordSchema.parse({
      ...row,
      partyName:
        ("partyName" in row ? row.partyName : partyMap.get(row.partyId)) ??
        "Unknown party",
      lines: lines
        .filter(({ line }) => line.orderId === row.id)
        .map(({ line, colorName, colorCode, colorPartyId, colorPartyName }) => {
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
        }),
    }),
  );
}
export async function getOrder(
  db: Db,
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
  const [record] = await hydrateOrders(db, [row]);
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
};
export async function listOrders(db: Db, query: ListQuery) {
  const denier = query.denier?.toLowerCase();
  const pattern = query.q
    ? `%${query.q.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`
    : undefined;
  const like = (column: SQLWrapper) =>
    sql`LOWER(${column}) LIKE ${pattern} ESCAPE '\\\\'`;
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
    pattern
      ? or(
          sql`LOWER(CONCAT('ord-', ${orders.number})) LIKE ${pattern} ESCAPE '\\\\'`,
          like(orders.partyReference),
          like(orders.notes),
          exists(
            db
              .select({ id: parties.id })
              .from(parties)
              .where(and(eq(parties.id, orders.partyId), like(parties.name))),
          ),
          exists(
            db
              .select({ id: orderLines.id })
              .from(orderLines)
              .leftJoin(colors, eq(colors.id, orderLines.colorId))
              .where(
                and(
                  eq(orderLines.orderId, orders.id),
                  or(
                    like(orderLines.denier),
                    like(orderLines.notes),
                    like(colors.name),
                    like(colors.code),
                  ),
                ),
              ),
          ),
        )
      : undefined,
  );
  const cursor =
    query.beforeDate && query.beforeId
      ? or(
          lt(orders.date, query.beforeDate),
          and(eq(orders.date, query.beforeDate), lt(orders.id, query.beforeId)),
        )
      : undefined;
  const [counts, rows] = await Promise.all([
    db
      .select({ status: orders.status, count: sql<number>`count(*)` })
      .from(orders)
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
      .orderBy(desc(orders.date), desc(orders.id))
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
    summary.totalMatching += count;
  }
  const hasMore = rows.length > 50;
  const result = await hydrateOrders(db, rows.slice(0, 50));
  const last = result.at(-1);
  return {
    orders: result,
    nextCursor: hasMore && last ? { date: last.date, id: last.id } : null,
    summary,
  };
}

export async function checkDuplicateOrders(
  db: Db,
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
  const records = await hydrateOrders(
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
