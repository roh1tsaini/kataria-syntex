import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { WorkRoleAccess } from "@kataria-syntex/shared/work-role-core";
import {
  OVERVIEW_INITIAL_BATCH,
  OVERVIEW_LANE_BATCH,
} from "@kataria-syntex/shared/overview";
import type {
  OverviewCriteria,
  OverviewCursor,
  OverviewLane,
  OverviewLanePage,
  OverviewResponse,
} from "@kataria-syntex/shared/overview";
import type { OperationRecords } from "@kataria-syntex/shared/packing-challan";
import { AuthorizationError } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  colors,
  operationRecords,
  orderLines,
  orders,
  parties,
} from "../db/schema";
import type { Database } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";
import { hydrateOrdersConcurrent } from "./orders";
import {
  decodeOperationRecord,
  operationSearchWord,
} from "./operation-records";

function overviewPermissions(
  auth: AuthContext,
  profile?: { role: string; workRole: WorkRoleAccess | null },
) {
  const actor = profile ?? {
    role: auth.role,
    workRole: auth.workPermissions
      ? {
          id: auth.workRoleId ?? auth.userId,
          name: "",
          permissions: auth.workPermissions,
          allWorkPermissions: false,
          version: auth.workRoleVersion ?? 1,
        }
      : null,
  };
  return {
    orders: canWork(actor, "orders.view") || canWork(actor, "orders.manage"),
    packing: canWork(actor, "stock.view") || canWork(actor, "packing.manage"),
    challans: canWork(actor, "stock.view") || canWork(actor, "challans.manage"),
  };
}

function isLanePermitted(
  lane: OverviewLane,
  allowed: ReturnType<typeof overviewPermissions>,
) {
  if (lane === "orders") return allowed.orders;
  if (lane === "packing") return allowed.packing;
  return allowed.challans;
}

async function queryOrdersLane(
  db: Database,
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: "orders" }>,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const partyName = sql`coalesce(${parties.name}, 'Unknown party')`;
  const colorParty = alias(parties, "overview_color_party");
  const statusLabel = sql<string>`case when ${orders.status} = 'in_progress' then 'in progress' else 'open' end`;
  const formattedDate = sql<string>`concat(${orders.date}, ' ', coalesce(date_format(${orders.date}, '%e %b %Y'), ''))`;
  const formattedDue = sql<string>`concat(coalesce(${orders.dueDate}, ''), ' ', coalesce(date_format(${orders.dueDate}, '%e %b %Y'), ''))`;
  const matching = and(
    eq(orders.companyId, company),
    isNull(orders.deletedAt),
    inArray(orders.status, ["open", "in_progress"]),
    ...words.map((word) =>
      or(
        containsWord(
          word,
          sql`'orders'`,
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
  const cursorCond = cursor
    ? reverse
      ? or(
          gt(orders.date, cursor.date),
          and(eq(orders.date, cursor.date), gt(orders.id, cursor.id)),
        )
      : or(
          lt(orders.date, cursor.date),
          and(eq(orders.date, cursor.date), lt(orders.id, cursor.id)),
        )
    : undefined;

  const [countRows, rows] = await Promise.all([
    db
      .select({ count: count() })
      .from(orders)
      .leftJoin(parties, eq(parties.id, orders.partyId))
      .where(matching),
    db
      .select({ ...getTableColumns(orders), partyName: parties.name })
      .from(orders)
      .leftJoin(parties, eq(parties.id, orders.partyId))
      .where(and(matching, cursorCond))
      .orderBy(
        ...(reverse
          ? [asc(orders.date), asc(orders.id)]
          : [desc(orders.date), desc(orders.id)]),
      )
      .limit(limit + 1),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = reverse
    ? rows.slice(0, limit).reverse()
    : rows.slice(0, limit);
  const items = await hydrateOrdersConcurrent(db, pageRows);
  const first = items[0];
  const last = items.at(-1);
  const makeCursor = (
    item: (typeof items)[number],
    edge?: "prev",
  ): OverviewCursor => ({
    scope,
    lane: "orders",
    date: item.date,
    id: item.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count: countRows[0]?.count ?? 0,
    slice: {
      items,
      nextCursor:
        (reverse ? Boolean(last) : hasMore && Boolean(last)) && last
          ? makeCursor(last)
          : null,
      prevCursor:
        (reverse
          ? hasMore && Boolean(first)
          : Boolean(cursor) && Boolean(first)) && first
          ? makeCursor(first, "prev")
          : null,
    },
  };
}

async function queryOperationLane<K extends "packing" | "challan">(
  db: Database,
  kind: K,
  lane: K extends "packing" ? "packing" : "challans",
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: "packing" | "challans" }>,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const matching = and(
    eq(operationRecords.kind, kind),
    eq(operationRecords.companyId, company),
    isNull(operationRecords.deletedAt),
    ...words.map((word) => operationSearchWord(kind, word)),
  );
  const cursorCond = cursor
    ? reverse
      ? or(
          gt(operationRecords.date, cursor.date),
          and(
            eq(operationRecords.date, cursor.date),
            gt(operationRecords.id, cursor.id),
          ),
        )
      : or(
          lt(operationRecords.date, cursor.date),
          and(
            eq(operationRecords.date, cursor.date),
            lt(operationRecords.id, cursor.id),
          ),
        )
    : undefined;

  const [totalsRows, rows] = await Promise.all([
    db
      .select({
        count: count(),
        boxesCount: sql<number>`cast(coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalBoxes'), 0) as signed)), 0) as signed)`,
        netKg: sql<number>`cast(coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), 0) as double)), 0) as double)`,
      })
      .from(operationRecords)
      .where(matching),
    db
      .select()
      .from(operationRecords)
      .where(and(matching, cursorCond))
      .orderBy(
        ...(reverse
          ? [asc(operationRecords.date), asc(operationRecords.id)]
          : [desc(operationRecords.date), desc(operationRecords.id)]),
      )
      .limit(limit + 1),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = reverse
    ? rows.slice(0, limit).reverse()
    : rows.slice(0, limit);
  const records: OperationRecords[K][] = pageRows.map((row) =>
    decodeOperationRecord(kind, row),
  );
  const first = records[0];
  const last = records.at(-1);
  const makeCursor = (
    record: OperationRecords[K],
    edge?: "prev",
  ): OverviewCursor => ({
    scope,
    lane,
    date: record.date,
    id: record.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count: Number(totalsRows[0]?.count ?? 0),
    boxesCount: Number(totalsRows[0]?.boxesCount ?? 0),
    netKg: Number(totalsRows[0]?.netKg ?? 0),
    slice: {
      records,
      nextCursor:
        (reverse ? Boolean(last) : hasMore && Boolean(last)) && last
          ? makeCursor(last)
          : null,
      prevCursor:
        (reverse
          ? hasMore && Boolean(first)
          : Boolean(cursor) && Boolean(first)) && first
          ? makeCursor(first, "prev")
          : null,
    },
  };
}

export async function readOverview(
  db: Database,
  auth: AuthContext,
  criteria: OverviewCriteria,
  scope: string,
  cursor?: OverviewCursor,
  profile?: { role: string; workRole: WorkRoleAccess | null },
): Promise<OverviewResponse | OverviewLanePage> {
  const allowed = overviewPermissions(auth, profile);
  const words = registerWords(criteria.q);

  if (criteria.lane) {
    if (!isLanePermitted(criteria.lane, allowed)) {
      throw new AuthorizationError();
    }
    if (criteria.lane === "orders") {
      const result = await queryOrdersLane(
        db,
        criteria.company,
        words,
        scope,
        OVERVIEW_LANE_BATCH,
        cursor?.lane === "orders" ? cursor : undefined,
      );
      return {
        lane: "orders",
        count: result.count,
        orders: result.slice,
      };
    }
    if (criteria.lane === "packing") {
      const result = await queryOperationLane(
        db,
        "packing",
        "packing",
        criteria.company,
        words,
        scope,
        OVERVIEW_LANE_BATCH,
        cursor?.lane === "packing" ? cursor : undefined,
      );
      return {
        lane: "packing",
        count: result.count,
        packing: result.slice,
      };
    }
    const result = await queryOperationLane(
      db,
      "challan",
      "challans",
      criteria.company,
      words,
      scope,
      OVERVIEW_LANE_BATCH,
      cursor?.lane === "challans" ? cursor : undefined,
    );
    return {
      lane: "challans",
      count: result.count,
      challans: result.slice,
    };
  }

  const [ordersData, packingData, challansData] = await Promise.all([
    allowed.orders
      ? queryOrdersLane(
          db,
          criteria.company,
          words,
          scope,
          OVERVIEW_INITIAL_BATCH,
        )
      : Promise.resolve(null),
    allowed.packing
      ? queryOperationLane(
          db,
          "packing",
          "packing",
          criteria.company,
          words,
          scope,
          OVERVIEW_INITIAL_BATCH,
        )
      : Promise.resolve(null),
    allowed.challans
      ? queryOperationLane(
          db,
          "challan",
          "challans",
          criteria.company,
          words,
          scope,
          OVERVIEW_INITIAL_BATCH,
        )
      : Promise.resolve(null),
  ]);

  return {
    allowed,
    summary: {
      ordersCount: ordersData ? ordersData.count : null,
      packingCount: packingData ? packingData.count : null,
      packingBoxesCount: packingData ? packingData.boxesCount : null,
      packingNetKg: packingData ? packingData.netKg : null,
      challansCount: challansData ? challansData.count : null,
      challansNetKg: challansData ? challansData.netKg : null,
    },
    orders: ordersData ? ordersData.slice : null,
    packing: packingData ? packingData.slice : null,
    challans: challansData ? challansData.slice : null,
  };
}
