import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  gte,
  isNull,
  lt,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { roundKg3 } from "@kataria-syntex/shared/challan-core";
import {
  computeOrderRowStage,
  orderRowNeeds,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import {
  OVERVIEW_INITIAL_BATCH,
  OVERVIEW_LANE_BATCH,
} from "@kataria-syntex/shared/overview";
import type {
  OverviewCriteria,
  OverviewCursor,
  OverviewLanePage,
  OverviewResponse,
} from "@kataria-syntex/shared/overview";
import type { OperationRecords } from "@kataria-syntex/shared/challan";
import {
  colors,
  operationRecords,
  orderLineProgress,
  orderLines,
  orders,
  parties,
} from "../db/schema";
import type { Database } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";
import {
  operationSearchWord,
  safeDecodeOperationRecord,
} from "./operation-records";

/** Company-day ISO date, so "recent" follows the Indian business day. */
function recentDateCutoff(days: number): string {
  const now = new Date(Date.now() + 330 * 60_000);
  now.setUTCDate(now.getUTCDate() - days);
  return now.toISOString().slice(0, 10);
}

type OrderRowLane = "orders" | "job_work" | "ready";

function laneCondition(lane: OrderRowLane) {
  if (lane === "orders") return eq(orderLineProgress.needToSend, 1);
  if (lane === "job_work") return eq(orderLineProgress.needAtWorker, 1);
  return eq(orderLineProgress.needReady, 1);
}

function laneExtraText(lane: OrderRowLane) {
  if (lane === "orders") return sql<string>`'orders to send'`;
  if (lane === "job_work") return sql<string>`'job work at worker'`;
  return sql<string>`'ready to deliver'`;
}

async function queryOrderRowsLane(
  db: Database,
  company: string,
  lane: OrderRowLane,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: OrderRowLane }>,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const partyNameExpr = sql<string>`coalesce((select p.name from parties p where p.id = ${orders.partyId}), 'Unknown party')`;
  const formattedDate = sql<string>`concat(${orders.date}, ' ', coalesce(date_format(${orders.date}, '%d/%m/%Y'), ''))`;
  const formattedDue = sql<string>`concat(coalesce(${orders.dueDate}, ''), ' ', coalesce(date_format(${orders.dueDate}, '%d/%m/%Y'), ''))`;

  const matching = and(
    eq(orders.companyId, company),
    isNull(orders.deletedAt),
    notInArray(orderLines.status, ["completed", "cancelled"]),
    laneCondition(lane),
    ...words.map((word) =>
      or(
        containsWord(
          word,
          laneExtraText(lane),
          sql`concat('ord-', ${orders.number})`,
          partyNameExpr,
          orderLines.denier,
          colors.name,
          formattedDate,
          formattedDue,
        ),
        exists(
          db
            .select({ id: parties.id })
            .from(parties)
            .where(
              and(
                eq(parties.id, orderLines.jobWorkerId),
                containsWord(word, parties.name),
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
          and(eq(orders.date, cursor.date), gt(orderLines.id, cursor.id)),
        )
      : or(
          lt(orders.date, cursor.date),
          and(eq(orders.date, cursor.date), lt(orderLines.id, cursor.id)),
        )
    : undefined;

  const [totalsRows, rows] = await Promise.all([
    db
      .select({
        count: count(),
        pendingKg:
          lane === "job_work"
            ? sql<number>`round(coalesce(sum(${orderLineProgress.pendingKg}), 0), 3)`.mapWith(
                Number,
              )
            : sql<number>`0`.mapWith(Number),
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .innerJoin(
        orderLineProgress,
        eq(orderLineProgress.orderLineId, orderLines.id),
      )
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .where(matching),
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
        status: orderLines.status,
        targetCones: orderLines.targetCones,
        targetKg: orderLines.targetKg,
        sentCones: orderLineProgress.sentCones,
        sentKg: orderLineProgress.sentKg,
        toSendCones: orderLineProgress.toSendCones,
        toSendKg: orderLineProgress.toSendKg,
        pendingCones: orderLineProgress.pendingCones,
        pendingKg: orderLineProgress.pendingKg,
        goodCones: orderLineProgress.goodCones,
        goodKg: orderLineProgress.goodKg,
        readyCones: orderLineProgress.readyCones,
        readyKg: orderLineProgress.readyKg,
        rejectedCones: orderLineProgress.rejectedCones,
        rejectedOpenCones: orderLineProgress.rejectedOpenCones,
        lostCones: orderLineProgress.lostCones,
        lostKg: orderLineProgress.lostKg,
        deliveredCones: orderLineProgress.deliveredCones,
        deliveredKg: orderLineProgress.deliveredKg,
        counted: orderLineProgress.counted,
        hasReturn: orderLineProgress.hasReturn,
        hasOpenLot: orderLineProgress.hasOpenLot,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .innerJoin(
        orderLineProgress,
        eq(orderLineProgress.orderLineId, orderLines.id),
      )
      .leftJoin(colors, eq(colors.id, orderLines.colorId))
      .leftJoin(parties, eq(parties.id, orderLines.jobWorkerId))
      .where(and(matching, cursorCond))
      .orderBy(
        ...(reverse
          ? [asc(orders.date), asc(orderLines.id)]
          : [desc(orders.date), desc(orderLines.id)]),
      )
      .limit(limit + 1),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = reverse
    ? rows.slice(0, limit).reverse()
    : rows.slice(0, limit);

  const items: OrderRowItem[] = pageRows.map((row) => {
    const status = row.status as OrderStatus;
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
      status,
      stage: computeOrderRowStage(status, progress),
      needs: orderRowNeeds(status, progress),
      progress,
    };
  });

  const first = items[0];
  const last = items.at(-1);
  const makeCursor = (item: OrderRowItem, edge?: "prev"): OverviewCursor => ({
    scope,
    lane,
    date: item.date,
    id: item.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count: Number(totalsRows[0]?.count ?? 0),
    pendingKg: roundKg3(Number(totalsRows[0]?.pendingKg ?? 0)),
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

async function queryChallansLane(
  db: Database,
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: "challans" }>,
  dateFrom?: string,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const matching = and(
    eq(operationRecords.kind, "challan"),
    eq(operationRecords.companyId, company),
    isNull(operationRecords.deletedAt),
    sql`case when json_valid(${operationRecords.data}) then coalesce(json_unquote(json_extract(${operationRecords.data}, '$.challanType')), '') else '' end = 'delivery'`,
    sql`json_valid(${operationRecords.data}) = 1`,
    sql`json_type(json_extract(${operationRecords.data}, '$.id')) = 'STRING'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.date')) = 'STRING'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.challanNo')) = 'STRING'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.rows')) = 'ARRAY'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.totalNetKg')) in ('INTEGER', 'DOUBLE', 'DECIMAL', 'UNSIGNED INTEGER')`,
    sql`json_type(json_extract(${operationRecords.data}, '$.totalCones')) in ('INTEGER', 'DOUBLE', 'DECIMAL', 'UNSIGNED INTEGER')`,
    dateFrom ? gte(operationRecords.date, dateFrom) : undefined,
    ...words.map((word) => operationSearchWord("challan", word)),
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
        netKg:
          sql<number>`round(coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), 0) as double)), 0), 3)`.mapWith(
            Number,
          ),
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
  const records: OperationRecords["challan"][] = pageRows.flatMap((row) => {
    const record = safeDecodeOperationRecord("challan", row);
    return record ? [record] : [];
  });
  const firstRow = pageRows[0];
  const lastRow = pageRows.at(-1);
  const makeCursor = (
    row: Pick<OperationRecords["challan"], "date" | "id">,
    edge?: "prev",
  ): OverviewCursor => ({
    scope,
    lane: "challans",
    date: row.date,
    id: row.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count: Number(totalsRows[0]?.count ?? 0),
    netKg: Number(totalsRows[0]?.netKg ?? 0),
    slice: {
      records,
      nextCursor:
        (reverse ? Boolean(lastRow) : hasMore && Boolean(lastRow)) && lastRow
          ? makeCursor(lastRow)
          : null,
      prevCursor:
        (reverse
          ? hasMore && Boolean(firstRow)
          : Boolean(cursor) && Boolean(firstRow)) && firstRow
          ? makeCursor(firstRow, "prev")
          : null,
    },
  };
}

export async function readOverview(
  db: Database,
  criteria: OverviewCriteria,
  scope: string,
  cursor?: OverviewCursor,
): Promise<OverviewResponse | OverviewLanePage> {
  const words = registerWords(criteria.q);
  const recentChallans = recentDateCutoff(30);

  if (criteria.lane) {
    if (criteria.lane === "orders") {
      const result = await queryOrderRowsLane(
        db,
        criteria.company,
        "orders",
        words,
        scope,
        OVERVIEW_LANE_BATCH,
        cursor?.lane === "orders" ? cursor : undefined,
      );
      return { lane: "orders", count: result.count, orders: result.slice };
    }
    if (criteria.lane === "job_work") {
      const result = await queryOrderRowsLane(
        db,
        criteria.company,
        "job_work",
        words,
        scope,
        OVERVIEW_LANE_BATCH,
        cursor?.lane === "job_work" ? cursor : undefined,
      );
      return { lane: "job_work", count: result.count, job_work: result.slice };
    }
    if (criteria.lane === "ready") {
      const result = await queryOrderRowsLane(
        db,
        criteria.company,
        "ready",
        words,
        scope,
        OVERVIEW_LANE_BATCH,
        cursor?.lane === "ready" ? cursor : undefined,
      );
      return { lane: "ready", count: result.count, ready: result.slice };
    }
    const result = await queryChallansLane(
      db,
      criteria.company,
      words,
      scope,
      OVERVIEW_LANE_BATCH,
      cursor?.lane === "challans" ? cursor : undefined,
      recentChallans,
    );
    return { lane: "challans", count: result.count, challans: result.slice };
  }

  const [ordersData, jobWorkData, readyData, challansData] = await Promise.all([
    queryOrderRowsLane(
      db,
      criteria.company,
      "orders",
      words,
      scope,
      OVERVIEW_INITIAL_BATCH,
    ),
    queryOrderRowsLane(
      db,
      criteria.company,
      "job_work",
      words,
      scope,
      OVERVIEW_INITIAL_BATCH,
    ),
    queryOrderRowsLane(
      db,
      criteria.company,
      "ready",
      words,
      scope,
      OVERVIEW_INITIAL_BATCH,
    ),
    queryChallansLane(
      db,
      criteria.company,
      words,
      scope,
      OVERVIEW_INITIAL_BATCH,
      undefined,
      recentChallans,
    ),
  ]);

  return {
    allowed: {
      orders: true,
      job_work: true,
      ready: true,
      challans: true,
    },
    summary: {
      ordersCount: ordersData.count,
      jobWorkCount: jobWorkData.count,
      jobWorkPendingKg: jobWorkData.pendingKg,
      readyCount: readyData.count,
      challansCount: challansData.count,
      challansNetKg: challansData.netKg,
    },
    orders: ordersData.slice,
    job_work: jobWorkData.slice,
    ready: readyData.slice,
    challans: challansData.slice,
  };
}
