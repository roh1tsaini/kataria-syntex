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
  notExists,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { WorkRoleAccess } from "@kataria-syntex/shared/work-role-core";
import { roundKg3 } from "@kataria-syntex/shared/packing-challan-core";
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
import {
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  OperationRecords,
} from "@kataria-syntex/shared/packing-challan";
import { AuthorizationError } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  batches,
  colors,
  jobWorkers,
  operationBatchAllocations,
  operationRecords,
  orderLines,
  orders,
  packingBoxLinks,
  parties,
} from "../db/schema";
import type { Database } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";
import { hydrateOrdersConcurrent } from "./orders";
import {
  allocateReceiveCredits,
  jobWorkSendProgress,
  type JobWorkSendProgress,
} from "./job-work";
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
    job_work: canWork(actor, "job_work.manage") || canWork(actor, "stock.view"),
    packing: canWork(actor, "stock.view") || canWork(actor, "packing.manage"),
    challans: canWork(actor, "stock.view") || canWork(actor, "challans.manage"),
  };
}

function isLanePermitted(
  lane: OverviewLane,
  allowed: ReturnType<typeof overviewPermissions>,
) {
  return allowed[lane];
}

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
  dateFrom?: string,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const matching = and(
    eq(operationRecords.kind, kind),
    eq(operationRecords.companyId, company),
    isNull(operationRecords.deletedAt),
    dateFrom ? gte(operationRecords.date, dateFrom) : undefined,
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
    jobWorkField("$.vehicleNo"),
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
      ...jobWorkSendProgress(send, receives, credits.get(send.id)),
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

function notAllocatedBox(db: Database, batchId: SQLWrapper) {
  const allocRecord = alias(operationRecords, "alloc_record");
  return notExists(
    db
      .select({ id: operationBatchAllocations.recordId })
      .from(operationBatchAllocations)
      .innerJoin(
        allocRecord,
        eq(allocRecord.id, operationBatchAllocations.recordId),
      )
      .where(
        and(
          eq(operationBatchAllocations.batchId, batchId),
          isNull(allocRecord.deletedAt),
          inArray(allocRecord.kind, ["job_work_send", "challan"]),
        ),
      ),
  );
}

type BoxBatch = {
  deletedAt: SQLWrapper;
  stage: SQLWrapper;
  kg: SQLWrapper;
  allocatedKg: SQLWrapper;
  quantityReviewRequired: SQLWrapper;
  allMaterialMoved: SQLWrapper;
  ownerType: SQLWrapper;
  ownerId: SQLWrapper;
};

function freeBox(
  db: Database,
  batch: BoxBatch,
  batchId: SQLWrapper,
  companyId: string,
) {
  return and(
    isNull(batch.deletedAt),
    eq(batch.stage, "packed"),
    eq(batch.quantityReviewRequired, 0),
    eq(batch.allMaterialMoved, 0),
    eq(batch.ownerType, "company"),
    eq(batch.ownerId, companyId),
    eq(batch.allocatedKg, 0),
    notAllocatedBox(db, batchId),
  );
}

async function queryPackingLane(
  db: Database,
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: "packing" }>,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const boxLink = alias(packingBoxLinks, "available_box_link");
  const boxBatch = alias(batches, "available_batch");
  const hasAvailableBox = exists(
    db
      .select({ id: boxLink.batchId })
      .from(boxLink)
      .innerJoin(boxBatch, eq(boxBatch.id, boxLink.batchId))
      .where(
        and(
          eq(boxLink.packingId, operationRecords.id),
          freeBox(db, boxBatch, boxLink.batchId, company),
        ),
      ),
  );
  const packingWords = and(
    ...words.map((word) => operationSearchWord("packing", word)),
  );
  const receiveWords = and(
    ...words.map((word) => operationSearchWord("job_work_receive", word)),
  );
  const matching = and(
    eq(operationRecords.kind, "packing"),
    eq(operationRecords.companyId, company),
    isNull(operationRecords.deletedAt),
    hasAvailableBox,
    packingWords,
  );
  // Available cartons come from Packing entries and from receives that
  // arrived already packed; both own their boxes through packing_box_links.
  const availableMatching = and(
    eq(operationRecords.companyId, company),
    isNull(operationRecords.deletedAt),
    or(
      and(eq(operationRecords.kind, "packing"), packingWords),
      and(
        eq(operationRecords.kind, "job_work_receive"),
        sql`json_unquote(json_extract(${operationRecords.data}, '$.alreadyPacked')) = 'true'`,
        receiveWords,
      ),
    ),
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

  const [totalsRows, rows, availableRows] = await Promise.all([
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
    db
      .select({
        boxes: sql<number>`count(*)`.as("available_boxes"),
        kg: sql<number>`round(coalesce(sum(${batches.kg}), 0), 3)`.as(
          "available_kg",
        ),
      })
      .from(operationRecords)
      .innerJoin(
        packingBoxLinks,
        eq(packingBoxLinks.packingId, operationRecords.id),
      )
      .innerJoin(batches, eq(batches.id, packingBoxLinks.batchId))
      .where(
        and(
          availableMatching,
          freeBox(db, batches, packingBoxLinks.batchId, company),
        ),
      ),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = reverse
    ? rows.slice(0, limit).reverse()
    : rows.slice(0, limit);
  const records: OperationRecords["packing"][] = pageRows.map((row) =>
    decodeOperationRecord("packing", row),
  );
  const first = records[0];
  const last = records.at(-1);
  const makeCursor = (
    record: OperationRecords["packing"],
    edge?: "prev",
  ): OverviewCursor => ({
    scope,
    lane: "packing",
    date: record.date,
    id: record.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count: Number(totalsRows[0]?.count ?? 0),
    boxesCount: Number(totalsRows[0]?.boxesCount ?? 0),
    netKg: Number(totalsRows[0]?.netKg ?? 0),
    availableBoxes: Number(availableRows[0]?.boxes ?? 0),
    availableKg: Number(availableRows[0]?.kg ?? 0),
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
  const recentChallans = recentDateCutoff(30);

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
    if (criteria.lane === "packing") {
      const result = await queryPackingLane(
        db,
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
      recentChallans,
    );
    return {
      lane: "challans",
      count: result.count,
      challans: result.slice,
    };
  }

  const [ordersData, jobWorkData, packingData, challansData] =
    await Promise.all([
      allowed.orders
        ? queryOrdersLane(
            db,
            criteria.company,
            words,
            scope,
            OVERVIEW_INITIAL_BATCH,
          )
        : Promise.resolve(null),
      allowed.job_work
        ? queryJobWorkLane(
            db,
            criteria.company,
            words,
            scope,
            OVERVIEW_INITIAL_BATCH,
          )
        : Promise.resolve(null),
      allowed.packing
        ? queryPackingLane(
            db,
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
            undefined,
            recentChallans,
          )
        : Promise.resolve(null),
    ]);

  return {
    allowed,
    summary: {
      ordersCount: ordersData ? ordersData.count : null,
      jobWorkCount: jobWorkData ? jobWorkData.count : null,
      jobWorkPendingKg: jobWorkData ? jobWorkData.pendingKg : null,
      jobWorkOverdueCount: jobWorkData ? jobWorkData.overdueCount : null,
      packingCount: packingData ? packingData.count : null,
      packingBoxesCount: packingData ? packingData.boxesCount : null,
      packingNetKg: packingData ? packingData.netKg : null,
      packingAvailableBoxesCount: packingData
        ? packingData.availableBoxes
        : null,
      packingAvailableNetKg: packingData ? packingData.availableKg : null,
      challansCount: challansData ? challansData.count : null,
      challansNetKg: challansData ? challansData.netKg : null,
    },
    orders: ordersData ? ordersData.slice : null,
    job_work: jobWorkData ? jobWorkData.slice : null,
    packing: packingData ? packingData.slice : null,
    challans: challansData ? challansData.slice : null,
  };
}
