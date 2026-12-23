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
import { roundKg3 } from "@kataria-syntex/shared/packing-challan-core";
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
import {
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  OperationRecords,
} from "@kataria-syntex/shared/packing-challan";
import {
  colors,
  jobWorkers,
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
  type JobWorkSendProgress,
} from "./job-work";
import {
  decodeOperationRecord,
  operationSearchWord,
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
  const records: OperationRecords["challan"][] = pageRows.map((row) =>
    decodeOperationRecord("challan", row),
  );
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

/** Company-day ISO date, so "today" follows the Indian business day. */
function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

/** A send is past its due date when due date plus alert days has passed. */
function isSendOverdue(
  send: JobWorkSendRecord,
  alertDays: number,
  today: string,
): boolean {
  const base = send.dueDate ?? send.date;
  const due = new Date(`${base}T00:00:00Z`);
  if (!Number.isFinite(due.getTime())) return false;
  due.setUTCDate(due.getUTCDate() + alertDays);
  return due.toISOString().slice(0, 10) < today;
}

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
    .select()
    .from(operationRecords)
    .where(matching)
    .orderBy(desc(operationRecords.date), desc(operationRecords.id));

  const parsedSends: JobWorkSendRecord[] = sendRows.flatMap((row) => {
    try {
      const parsed = jobWorkSendRecordSchema.safeParse(JSON.parse(row.data));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });

  const empty = {
    count: 0,
    pendingKg: 0,
    overdueCount: 0,
    slice: { records: [], nextCursor: null, prevCursor: null },
  };
  if (!parsedSends.length) return empty;

  const [receiveRows, workerRows] = await Promise.all([
    db
      .select({ data: operationRecords.data })
      .from(operationRecords)
      .where(
        and(
          eq(operationRecords.companyId, company),
          eq(operationRecords.kind, "job_work_receive"),
          isNull(operationRecords.deletedAt),
        ),
      ),
    db
      .select({
        partyId: jobWorkers.partyId,
        alertDays: jobWorkers.alertDays,
      })
      .from(jobWorkers)
      .where(
        inArray(jobWorkers.partyId, [
          ...new Set(parsedSends.map((send) => send.jobWorkerId)),
        ]),
      ),
  ]);

  const receives: JobWorkReceiveRecord[] = receiveRows.flatMap((row) => {
    try {
      const parsed = jobWorkReceiveRecordSchema.safeParse(JSON.parse(row.data));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
  const alertDays = new Map<string, number>();
  for (const row of workerRows) {
    if (row.alertDays !== null) alertDays.set(row.partyId, row.alertDays);
  }

  // The same split the register and Match & Analysis use, so a receive shared
  // by two sends is not credited whole to both.
  const credits = allocateReceiveCredits(parsedSends, receives);
  const hydrated: (JobWorkSendRecord & JobWorkSendProgress)[] = parsedSends.map(
    (send) => ({
      ...send,
      ...jobWorkSendProgress(send, credits.get(send.id)),
    }),
  );
  const pending = hydrated.filter(
    (send) =>
      !send.closedManually &&
      send.pendingStatus !== "completed" &&
      (send.pendingKg ?? 0) > 0,
  );

  const today = todayIst();
  const count = pending.length;
  const pendingKg = roundKg3(
    pending.reduce((sum, send) => sum + (send.pendingKg ?? 0), 0),
  );
  const overdueCount = pending.filter((send) =>
    isSendOverdue(send, alertDays.get(send.jobWorkerId) ?? 7, today),
  ).length;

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
  const first = pageItems[0];
  const last = pageItems.at(-1);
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
    overdueCount,
    slice: {
      records: pageItems,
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
      jobWorkOverdueCount: jobWorkData.overdueCount,
      challansCount: challansData.count,
      challansNetKg: challansData.netKg,
    },
    orders: ordersData.slice,
    job_work: jobWorkData.slice,
    challans: challansData.slice,
  };
}
