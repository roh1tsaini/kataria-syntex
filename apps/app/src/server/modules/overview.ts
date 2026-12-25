import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { roundKg3 } from "@kataria-syntex/shared/challan-core";
import { emptyOrderProgress } from "@kataria-syntex/shared/orders-core";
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
import type {
  JobWorkSendRecord,
  OperationRecords,
} from "@kataria-syntex/shared/challan";
import {
  colors,
  operationRecords,
  orderLines,
  orders,
  parties,
} from "../db/schema";
import type { Database } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";
import { hydrateOrdersConcurrent, orderProgressFor } from "./orders";
import {
  allocateReceiveCredits,
  jobWorkSendProgress,
  receivesForSends,
  type JobWorkSendCreditInput,
} from "./job-work";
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
  const statusLabel = sql<string>`case when ${orders.status} = 'in_progress' then 'in progress' else 'open' end`;
  const formattedDate = sql<string>`concat(${orders.date}, ' ', coalesce(date_format(${orders.date}, '%d/%m/%Y'), ''))`;
  const formattedDue = sql<string>`concat(coalesce(${orders.dueDate}, ''), ' ', coalesce(date_format(${orders.dueDate}, '%d/%m/%Y'), ''))`;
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
  const hydrated = await hydrateOrdersConcurrent(db, pageRows);
  const progress = await orderProgressFor(db, company, hydrated);
  const items = hydrated.map((order) => ({
    ...order,
    progress: progress.get(order.id) ?? emptyOrderProgress(),
  }));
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
  const first = records[0];
  const last = records.at(-1);
  const makeCursor = (
    record: OperationRecords["challan"],
    edge?: "prev",
  ): OverviewCursor => ({
    scope,
    lane: "challans",
    date: record.date,
    id: record.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count: Number(totalsRows[0]?.count ?? 0),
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

const jobWorkField = (path: string) =>
  sql`json_unquote(json_extract(${operationRecords.data}, ${path}))`;

function jobWorkSearchWord(word: string) {
  return containsWord(
    word,
    operationRecords.date,
    jobWorkField("$.sendNo"),
    jobWorkField("$.jobWorkerName"),
    jobWorkField("$.orderNo"),
    jobWorkField("$.financialYear"),
    jobWorkField("$.remarks"),
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].lotNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].boxNo') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].denier') as char)`,
    sql`cast(json_extract(${operationRecords.data}, '$.rows[*].colorLabel') as char)`,
  );
}

type JobWorkLaneSend = JobWorkSendCreditInput & {
  rowId: string;
  date: string;
  closedManually: boolean;
};

async function queryJobWorkLane(
  db: Database,
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: "job_work" }>,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  // Only the stored closed flag narrows in SQL; pending weight needs the
  // exact receive split, which SQL json_contains cannot compute without
  // crediting a shared receive whole to every send it names.
  const matching = and(
    eq(operationRecords.kind, "job_work_send"),
    eq(operationRecords.companyId, company),
    isNull(operationRecords.deletedAt),
    sql`coalesce(cast(json_extract(${operationRecords.data}, '$.closedManually') as signed), 0) = 0`,
    ...words.map(jobWorkSearchWord),
  );

  const sendRows = await db
    .select({
      rowId: operationRecords.id,
      id: sql<
        string | null
      >`json_unquote(json_extract(${operationRecords.data}, '$.id'))`.as(
        "send_id",
      ),
      date: sql<
        string | null
      >`json_unquote(json_extract(${operationRecords.data}, '$.date'))`.as(
        "send_date",
      ),
      totalNetKg:
        sql<number>`cast(coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), 0) as double)`
          .mapWith(Number)
          .as("total_net_kg"),
      totalCones:
        sql<number>`cast(coalesce(json_extract(${operationRecords.data}, '$.totalCones'), 0) as double)`
          .mapWith(Number)
          .as("total_cones"),
      closedManually:
        sql<number>`coalesce(cast(json_extract(${operationRecords.data}, '$.closedManually') as signed), 0)`
          .mapWith(Number)
          .as("closed_manually"),
    })
    .from(operationRecords)
    .where(
      and(
        matching,
        sql`json_valid(${operationRecords.data}) = 1`,
        sql`json_type(json_extract(${operationRecords.data}, '$.id')) = 'STRING'`,
        sql`json_type(json_extract(${operationRecords.data}, '$.date')) = 'STRING'`,
        sql`json_type(json_extract(${operationRecords.data}, '$.sendNo')) = 'STRING'`,
        sql`json_type(json_extract(${operationRecords.data}, '$.rows')) = 'ARRAY'`,
        sql`(json_type(json_extract(${operationRecords.data}, '$.closedManually')) is null or json_type(json_extract(${operationRecords.data}, '$.closedManually')) = 'BOOLEAN')`,
        sql`json_type(json_extract(${operationRecords.data}, '$.totalNetKg')) in ('INTEGER', 'DOUBLE', 'DECIMAL', 'UNSIGNED INTEGER')`,
        sql`json_type(json_extract(${operationRecords.data}, '$.totalCones')) in ('INTEGER', 'DOUBLE', 'DECIMAL', 'UNSIGNED INTEGER')`,
      ),
    )
    .orderBy(desc(operationRecords.date), desc(operationRecords.id));

  const sends: JobWorkLaneSend[] = sendRows.flatMap((row) =>
    row.id && row.date
      ? [
          {
            rowId: row.rowId,
            id: row.id,
            date: row.date,
            totalNetKg: Number(row.totalNetKg),
            totalCones: Number(row.totalCones),
            closedManually: Number(row.closedManually) !== 0,
          },
        ]
      : [],
  );

  const empty = {
    count: 0,
    pendingKg: 0,
    slice: { records: [], nextCursor: null, prevCursor: null },
  };
  if (!sends.length) return empty;

  const receives = await receivesForSends(
    db,
    company,
    sends.map((send) => send.id),
  );

  // The same split the register and Match & Analysis use, so a receive shared
  // by two sends is not credited whole to both.
  const credits = allocateReceiveCredits(sends, receives);
  const hydrated = sends.map((send) => ({
    ...send,
    ...jobWorkSendProgress(send, credits.get(send.id)),
  }));
  const pending = hydrated.filter(
    (send) =>
      !send.closedManually &&
      send.pendingStatus !== "completed" &&
      (send.pendingKg ?? 0) > 0,
  );

  const count = pending.length;
  const pendingKg = roundKg3(
    pending.reduce((sum, send) => sum + (send.pendingKg ?? 0), 0),
  );

  // Paginate the filtered pending set in JS so cursors, counts and records
  // all describe the same rows.
  const curated = cursor
    ? pending.filter((send) =>
        reverse
          ? send.date > cursor.date ||
            (send.date === cursor.date && send.id > cursor.id)
          : send.date < cursor.date ||
            (send.date === cursor.date && send.id < cursor.id),
      )
    : pending;
  const hasMore = curated.length > limit;
  const pageItems = reverse
    ? curated.slice(0, limit).reverse()
    : curated.slice(0, limit);
  const pageRowIds = pageItems.map((item) => item.rowId);
  const fullRows = pageRowIds.length
    ? await db
        .select()
        .from(operationRecords)
        .where(
          and(
            eq(operationRecords.companyId, company),
            eq(operationRecords.kind, "job_work_send"),
            isNull(operationRecords.deletedAt),
            inArray(operationRecords.id, pageRowIds),
          ),
        )
    : [];
  const fullById = new Map<string, JobWorkSendRecord>();
  for (const row of fullRows) {
    const record = safeDecodeOperationRecord("job_work_send", row);
    if (record) fullById.set(row.id, record);
  }
  const progressById = new Map(hydrated.map((item) => [item.id, item]));
  const records = pageItems.flatMap((item) => {
    const record = fullById.get(item.rowId);
    const progress = progressById.get(item.id);
    if (!record || !progress) return [];
    return [
      {
        ...record,
        receivedGoodKg: progress.receivedGoodKg,
        receivedRejectKg: progress.receivedRejectKg,
        receivedCones: progress.receivedCones,
        pendingKg: progress.pendingKg,
        pendingStatus: progress.pendingStatus,
      },
    ];
  });
  const first = records[0];
  const last = records.at(-1);
  const makeCursor = (
    record: JobWorkSendRecord,
    edge?: "prev",
  ): OverviewCursor => ({
    scope,
    lane: "job_work",
    date: record.date,
    id: record.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count,
    pendingKg,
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
  criteria: OverviewCriteria,
  scope: string,
  cursor?: OverviewCursor,
): Promise<OverviewResponse | OverviewLanePage> {
  const words = registerWords(criteria.q);
  const recentChallans = recentDateCutoff(30);

  if (criteria.lane) {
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
    if (criteria.lane === "job_work") {
      const result = await queryJobWorkLane(
        db,
        criteria.company,
        words,
        scope,
        OVERVIEW_LANE_BATCH,
        cursor?.lane === "job_work" ? cursor : undefined,
      );
      return {
        lane: "job_work",
        count: result.count,
        job_work: result.slice,
      };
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
    return {
      lane: "challans",
      count: result.count,
      challans: result.slice,
    };
  }

  const [ordersData, jobWorkData, challansData] = await Promise.all([
    queryOrdersLane(db, criteria.company, words, scope, OVERVIEW_INITIAL_BATCH),
    queryJobWorkLane(
      db,
      criteria.company,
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
      challans: true,
    },
    summary: {
      ordersCount: ordersData.count,
      jobWorkCount: jobWorkData.count,
      jobWorkPendingKg: jobWorkData.pendingKg,
      challansCount: challansData.count,
      challansNetKg: challansData.netKg,
    },
    orders: ordersData.slice,
    job_work: jobWorkData.slice,
    challans: challansData.slice,
  };
}
