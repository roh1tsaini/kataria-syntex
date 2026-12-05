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
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { WorkRoleAccess } from "@kataria-syntex/shared/work-role-core";
import {
  OVERVIEW_INITIAL_BATCH,
  OVERVIEW_LANE_BATCH,
  workerArrivalDisplayNetKg,
} from "@kataria-syntex/shared";
import type {
  OverviewCriteria,
  OverviewCursor,
  OverviewLane,
  OverviewLanePage,
  OverviewResponse,
  RawStockSummary,
  WorkerArrivalListItem,
} from "@kataria-syntex/shared";
import { AuthorizationError } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  batches,
  colors,
  jobSends,
  orderLines,
  orders,
  parties,
  rawEntries,
} from "../db/schema";
import { rawStockEvidence } from "../db/raw-stock-evidence";
import {
  workerArrivals,
  workerReturnOutputs,
  workerSendBalances,
} from "../db/worker-returns";
import type { Database } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";
import { hydrateOrders } from "./orders";
import {
  type JoinedRawEntry,
  entryOwner,
  joinedWithOwner,
  ownerCompany,
  ownerParty,
  toEntry,
} from "./raw-material-data";
import {
  loadLatestRawStockChecks,
  resolveBatchRawStockSummary,
} from "./raw-stock";
import { readWorkerSendBalances } from "./worker-send-balance";

/** Physical-check lookups reuse the 200-row cap of the evidence loader. */
const RAW_LANE_SCAN_BATCH = 200;

export function overviewPermissions(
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
    raw: canWork(actor, "stock.view") || canWork(actor, "receipts.manage"),
    job:
      canWork(actor, "stock.view") ||
      canWork(actor, "job_work.manage") ||
      canWork(actor, "job_work.settle"),
  };
}

function isLanePermitted(
  lane: OverviewLane,
  allowed: ReturnType<typeof overviewPermissions>,
) {
  if (lane === "orders") return allowed.orders;
  if (lane === "stock") return allowed.raw;
  return allowed.job;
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
  const items = await hydrateOrders(db, pageRows);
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

/** Home's Factory stock contract: needs a check, or still has something to send. */
export function isRawLaneActionable(
  stock: Pick<
    RawStockSummary,
    "requiresCheck" | "allMaterialMoved" | "availableKg"
  >,
): boolean {
  return (
    stock.requiresCheck ||
    (!stock.allMaterialMoved &&
      (stock.availableKg === null || stock.availableKg > 0))
  );
}

type RawLaneKey = { date: string; createdAt: string; id: string };
type RawLaneRow = JoinedRawEntry & {
  ownerCompanyId: string | null;
  ownerCompanyName: string | null;
  ownerPartyId: string | null;
  ownerPartyName: string | null;
};
type RawLanePageRow = { row: RawLaneRow; stock: RawStockSummary };

/** Ascending scan order: date, then createdAt, with the id ordering oldest first. */
function compareRawLaneKeys(a: RawLaneKey, b: RawLaneKey): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id > b.id ? -1 : 1;
}

/** Keyset continuation: the rows that follow `after` in the ascending scan. */
function rawLaneAfter(after: RawLaneKey) {
  return or(
    gt(rawEntries.date, after.date),
    and(
      eq(rawEntries.date, after.date),
      or(
        gt(rawEntries.createdAt, after.createdAt),
        and(
          eq(rawEntries.createdAt, after.createdAt),
          lt(rawEntries.id, after.id),
        ),
      ),
    ),
  );
}

/**
 * A retained physical check can still ask for action after the paper balance
 * reads empty, so those receipts stay in the scan.
 */
function rawStockCheckExists(db: Database) {
  return exists(
    db
      .select({ id: rawStockEvidence.id })
      .from(rawStockEvidence)
      .where(
        and(
          eq(rawStockEvidence.batchId, batches.id),
          eq(rawStockEvidence.kind, "physical_check"),
        ),
      ),
  );
}

function rawLaneRows(db: Database) {
  return db
    .select(joinedWithOwner)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
    .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId));
}

/**
 * Walk the candidate receipts once in register order and let the shared
 * resolver decide inclusion, so the returned page, the actionable count and
 * the cursors always agree with the register.
 */
async function scanRawLane(
  db: Database,
  matching: SQL,
  cursor: Extract<OverviewCursor, { lane: "stock" }> | undefined,
  limit: number,
  reverse: boolean,
): Promise<{ rows: RawLanePageRow[]; hasMore: boolean; actionable: number }> {
  const page: RawLanePageRow[] = [];
  let actionable = 0;
  let after: RawLaneKey | null = null;
  for (;;) {
    const rows: RawLaneRow[] = await rawLaneRows(db)
      .where(and(matching, after === null ? undefined : rawLaneAfter(after)))
      .orderBy(
        asc(rawEntries.date),
        asc(rawEntries.createdAt),
        desc(rawEntries.id),
      )
      .limit(RAW_LANE_SCAN_BATCH);
    if (rows.length === 0) break;
    const checks = await loadLatestRawStockChecks(
      db,
      rows.map((row) => row.batchId),
    );
    for (const row of rows) {
      const stock = resolveBatchRawStockSummary(
        {
          stockRevision: row.stockRevision,
          kg: row.netKg,
          allocatedKg: row.allocatedKg,
          allMaterialMoved: row.allMaterialMoved,
          quantityReviewRequired: row.quantityReviewRequired,
        },
        checks.get(row.batchId) ?? null,
      );
      if (!isRawLaneActionable(stock)) continue;
      actionable += 1;
      if (cursor) {
        const position = compareRawLaneKeys(
          { date: row.date, createdAt: row.createdAt, id: row.id },
          cursor,
        );
        if (reverse ? position <= 0 : position >= 0) continue;
      }
      if (reverse) {
        // Backwards: the oldest would-be rows sit closest to the cursor.
        if (page.length < limit + 1) page.push({ row, stock });
      } else {
        // Forwards: keep the newest would-be rows and let older ones drop.
        page.push({ row, stock });
        if (page.length > limit + 1) page.shift();
      }
    }
    if (rows.length < RAW_LANE_SCAN_BATCH) break;
    const last = rows[rows.length - 1];
    if (!last) break;
    after = { date: last.date, createdAt: last.createdAt, id: last.id };
  }
  const kept = reverse
    ? page.slice(0, limit)
    : page.slice(Math.max(0, page.length - limit));
  return {
    rows: kept.reverse(),
    hasMore: page.length > limit,
    actionable,
  };
}

async function queryRawLane(
  db: Database,
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: "stock" }>,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const companyFilter = and(
    eq(batches.companyId, company),
    isNull(rawEntries.deletedAt),
    or(isNotNull(ownerCompany.id), isNotNull(ownerParty.id)),
  );
  // Paper can read finished while a retained physical check, a negative paper
  // balance or an unknown weight still needs attention: keep those candidates
  // in the scan and leave the decision to the shared resolver.
  const candidate = or(
    eq(batches.quantityReviewRequired, 1),
    eq(batches.allMaterialMoved, 0),
    rawStockCheckExists(db),
    and(
      isNotNull(batches.kg),
      sql`round(${batches.kg} * 1000) < round(${batches.allocatedKg} * 1000)`,
    ),
    sql`${batches.allocatedKg} < 0`,
  );
  const ownerName = sql<string>`coalesce(${ownerCompany.name}, ${ownerParty.name})`;
  const stageText = sql<string>`concat(case when ${batches.quantityReviewRequired} = 1 then 'factory stock check stock before moving held' else 'factory stock available' end, case when ${rawEntries.entryKind} = 'opening_stock' then ' opening stock' else '' end, case when ${rawEntries.creditNoteWithStock} = 1 then ' credit note' else '' end)`;
  const formattedDate = sql<string>`concat(${rawEntries.date}, ' ', coalesce(date_format(${rawEntries.date}, '%e %b %Y'), ''))`;
  const matching = and(
    companyFilter,
    candidate,
    ...words.map((word) =>
      containsWord(
        word,
        parties.name,
        ownerName,
        batches.lotNo,
        batches.denier,
        rawEntries.doNo,
        rawEntries.supplierChallanNo,
        rawEntries.invoiceNo,
        rawEntries.notes,
        rawEntries.id,
        formattedDate,
        stageText,
      ),
    ),
  );
  const matchingCond = matching ?? sql`false`;

  const [summaryRows, scanned] = await Promise.all([
    db
      .select({
        total: count(),
        knownKg:
          sql<number>`round(coalesce(sum(round(${batches.kg} * 1000)), 0) / 1000, 3)`.mapWith(
            Number,
          ),
        unweighedCount:
          sql<number>`count(case when ${batches.kg} is null then 1 end)`.mapWith(
            Number,
          ),
        supplierCount:
          sql<number>`count(distinct ${rawEntries.supplierId})`.mapWith(Number),
      })
      .from(rawEntries)
      .innerJoin(batches, eq(batches.id, rawEntries.batchId))
      .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
      .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
      .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
      .where(companyFilter),
    scanRawLane(db, matchingCond, cursor, limit, reverse),
  ]);

  const pageRows = scanned.rows;
  const entries = pageRows.flatMap(({ row }) => {
    const owner = entryOwner(row);
    return owner ? [toEntry(row, owner)] : [];
  });
  const stock: Record<string, RawStockSummary> = {};
  for (const { row, stock: summarised } of pageRows) stock[row.id] = summarised;
  const summary = {
    total: summaryRows[0]?.total ?? 0,
    actionable: scanned.actionable,
    knownKg: summaryRows[0]?.knownKg ?? 0,
    unweighedCount: summaryRows[0]?.unweighedCount ?? 0,
    supplierCount: summaryRows[0]?.supplierCount ?? 0,
  };
  const hasMore = scanned.hasMore;
  const first = pageRows[0]?.row;
  const last = pageRows.at(-1)?.row;
  const makeCursor = (row: RawLaneRow, edge?: "prev"): OverviewCursor => ({
    scope,
    lane: "stock",
    date: row.date,
    createdAt: row.createdAt,
    id: row.id,
    ...(edge ? { edge } : {}),
  });

  return {
    summary,
    slice: {
      entries,
      stock,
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

async function queryJobLane(
  db: Database,
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: "job" }>,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const companyFilter = and(
    eq(jobSends.companyId, company),
    isNull(workerSendBalances.closedAt),
  );
  const workerNameExpr = sql<string>`coalesce(nullif(json_unquote(json_extract(${jobSends.data}, '$.workerName')), ''), ${parties.name}, '')`;
  const balanceText = sql<string>`case when ${workerSendBalances.sendId} is null then 'worker balance unavailable balance unknown pending weight unavailable' else 'worker responsibility open with worker' end`;
  const formattedDate = sql<string>`concat(${jobSends.date}, ' ', coalesce(date_format(${jobSends.date}, '%e %b %Y'), ''))`;
  const matching = and(
    companyFilter,
    ...words.map((word) =>
      containsWord(
        word,
        sql`'job work'`,
        workerNameExpr,
        jobSends.number,
        sql`json_unquote(json_extract(${jobSends.data}, '$.lotNo'))`,
        sql`json_unquote(json_extract(${jobSends.data}, '$.ownerName'))`,
        sql`json_unquote(json_extract(${jobSends.data}, '$.denier'))`,
        sql`json_unquote(json_extract(${jobSends.data}, '$.remarks'))`,
        sql`json_extract(${jobSends.data}, '$.rows[*].colorName')`,
        formattedDate,
        balanceText,
      ),
    ),
  );
  const cursorCond = cursor
    ? reverse
      ? or(
          gt(jobSends.date, cursor.date),
          and(
            eq(jobSends.date, cursor.date),
            or(
              gt(jobSends.createdAt, cursor.createdAt),
              and(
                eq(jobSends.createdAt, cursor.createdAt),
                lt(jobSends.id, cursor.id),
              ),
            ),
          ),
        )
      : or(
          lt(jobSends.date, cursor.date),
          and(
            eq(jobSends.date, cursor.date),
            or(
              lt(jobSends.createdAt, cursor.createdAt),
              and(
                eq(jobSends.createdAt, cursor.createdAt),
                gt(jobSends.id, cursor.id),
              ),
            ),
          ),
        )
    : undefined;

  const [countRows, rows] = await Promise.all([
    db
      .select({
        count: count(),
        missingBalances:
          sql<number>`count(case when ${workerSendBalances.sendId} is null then 1 end)`.mapWith(
            Number,
          ),
      })
      .from(jobSends)
      .leftJoin(parties, eq(parties.id, jobSends.workerId))
      .leftJoin(workerSendBalances, eq(workerSendBalances.sendId, jobSends.id))
      .where(matching),
    db
      .select({ data: jobSends.data })
      .from(jobSends)
      .leftJoin(parties, eq(parties.id, jobSends.workerId))
      .leftJoin(workerSendBalances, eq(workerSendBalances.sendId, jobSends.id))
      .where(and(matching, cursorCond))
      .orderBy(
        ...(reverse
          ? [asc(jobSends.date), asc(jobSends.createdAt), desc(jobSends.id)]
          : [desc(jobSends.date), desc(jobSends.createdAt), asc(jobSends.id)]),
      )
      .limit(limit + 1),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = reverse
    ? rows.slice(0, limit).reverse()
    : rows.slice(0, limit);
  const sends = pageRows.map(
    (row) =>
      JSON.parse(row.data) as OverviewResponse["job"] extends infer J
        ? J extends { sends: Array<infer S> }
          ? S
          : never
        : never,
  );
  const balances = await readWorkerSendBalances(
    db,
    company,
    sends.map((send) => send.id),
  );
  const first = sends[0];
  const last = sends.at(-1);
  const makeCursor = (
    send: (typeof sends)[number],
    edge?: "prev",
  ): OverviewCursor => ({
    scope,
    lane: "job",
    date: send.date,
    createdAt: send.createdAt,
    id: send.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count: countRows[0]?.count ?? 0,
    missingBalances: countRows[0]?.missingBalances ?? 0,
    slice: {
      sends,
      balances,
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

async function queryReturnsLane(
  db: Database,
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor?: Extract<OverviewCursor, { lane: "returns" }>,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const workerName = sql<string>`coalesce(${parties.name}, 'Worker unavailable')`;
  const hasMatched = exists(
    db
      .select({ id: workerReturnOutputs.id })
      .from(workerReturnOutputs)
      .where(
        and(
          eq(workerReturnOutputs.arrivalId, workerArrivals.id),
          eq(workerReturnOutputs.matchingStatus, "matched"),
        ),
      ),
  );
  const hasUnmatched = exists(
    db
      .select({ id: workerReturnOutputs.id })
      .from(workerReturnOutputs)
      .where(
        and(
          eq(workerReturnOutputs.arrivalId, workerArrivals.id),
          ne(workerReturnOutputs.matchingStatus, "matched"),
        ),
      ),
  );
  const hasUnchecked = exists(
    db
      .select({ id: workerReturnOutputs.id })
      .from(workerReturnOutputs)
      .where(
        and(
          eq(workerReturnOutputs.arrivalId, workerArrivals.id),
          eq(workerReturnOutputs.qcStatus, "unchecked"),
        ),
      ),
  );
  const hasFailed = exists(
    db
      .select({ id: workerReturnOutputs.id })
      .from(workerReturnOutputs)
      .where(
        and(
          eq(workerReturnOutputs.arrivalId, workerArrivals.id),
          eq(workerReturnOutputs.qcStatus, "failed"),
        ),
      ),
  );
  const matchingLabel = sql<string>`case when ${hasMatched} then 'partly matched' else 'needs matching' end`;
  const qcLabel = sql<string>`concat(case when ${hasUnchecked} then 'awaiting qc ' else '' end, case when ${hasFailed} then 'failed portion' else '' end)`;
  const formattedDate = sql<string>`concat(${workerArrivals.date}, ' ', coalesce(date_format(${workerArrivals.date}, '%e %b %Y'), ''))`;
  const matching = and(
    eq(workerArrivals.companyId, company),
    hasUnmatched,
    ...words.map((word) =>
      containsWord(
        word,
        sql`'returns'`,
        workerName,
        workerArrivals.challanNo,
        workerArrivals.notes,
        workerArrivals.id,
        matchingLabel,
        qcLabel,
        formattedDate,
      ),
    ),
  );
  const cursorCond = cursor
    ? reverse
      ? or(
          gt(workerArrivals.date, cursor.date),
          and(
            eq(workerArrivals.date, cursor.date),
            gt(workerArrivals.id, cursor.id),
          ),
        )
      : or(
          lt(workerArrivals.date, cursor.date),
          and(
            eq(workerArrivals.date, cursor.date),
            lt(workerArrivals.id, cursor.id),
          ),
        )
    : undefined;

  const [countRows, headers] = await Promise.all([
    db
      .select({ count: count() })
      .from(workerArrivals)
      .leftJoin(parties, eq(parties.id, workerArrivals.workerId))
      .where(matching),
    db
      .select({
        id: workerArrivals.id,
        companyId: workerArrivals.companyId,
        workerId: workerArrivals.workerId,
        date: workerArrivals.date,
        challanNo: workerArrivals.challanNo,
        notes: workerArrivals.notes,
        netKg: workerArrivals.netKg,
        revision: workerArrivals.revision,
        workerDisplayName: parties.name,
      })
      .from(workerArrivals)
      .leftJoin(parties, eq(parties.id, workerArrivals.workerId))
      .where(and(matching, cursorCond))
      .orderBy(
        ...(reverse
          ? [asc(workerArrivals.date), asc(workerArrivals.id)]
          : [desc(workerArrivals.date), desc(workerArrivals.id)]),
      )
      .limit(limit + 1),
  ]);

  const hasMore = headers.length > limit;
  const pageHeaders = reverse
    ? headers.slice(0, limit).reverse()
    : headers.slice(0, limit);
  const portions = pageHeaders.length
    ? await db
        .select({
          arrivalId: workerReturnOutputs.arrivalId,
          matchingStatus: workerReturnOutputs.matchingStatus,
          recovered: workerReturnOutputs.recovered,
          qcStatus: workerReturnOutputs.qcStatus,
          netKg: workerReturnOutputs.netKg,
        })
        .from(workerReturnOutputs)
        .where(
          inArray(
            workerReturnOutputs.arrivalId,
            pageHeaders.map((item) => item.id),
          ),
        )
    : [];
  const byArrival = new Map<string, typeof portions>();
  for (const portion of portions) {
    const group = byArrival.get(portion.arrivalId) ?? [];
    group.push(portion);
    byArrival.set(portion.arrivalId, group);
  }
  const workerNames: Record<string, string> = {};
  const arrivals: WorkerArrivalListItem[] = pageHeaders.map((header) => {
    const outputs = byArrival.get(header.id) ?? [];
    const matched = outputs.filter(
      (output) => output.matchingStatus === "matched",
    ).length;
    workerNames[header.workerId] =
      header.workerDisplayName ?? "Worker unavailable";
    return {
      id: header.id,
      companyId: header.companyId,
      workerId: header.workerId,
      ...(header.workerDisplayName
        ? { workerName: header.workerDisplayName }
        : {}),
      date: header.date,
      challanNo: header.challanNo,
      notes: header.notes,
      netKg: workerArrivalDisplayNetKg(
        header.netKg,
        outputs.map((output) => output.netKg),
      ),
      revision: header.revision,
      matchingStatus:
        matched === outputs.length
          ? "matched"
          : matched > 0
            ? "partially_matched"
            : "needs_matching",
      portionCount: outputs.length,
      pendingRecoveryPortionCount: outputs.filter(
        (output) => output.recovered === 1,
      ).length,
      uncheckedPortionCount: outputs.filter(
        (output) => output.qcStatus === "unchecked",
      ).length,
      failedPortionCount: outputs.filter(
        (output) => output.qcStatus === "failed",
      ).length,
    };
  });

  const first = arrivals[0];
  const last = arrivals.at(-1);
  const makeCursor = (
    item: WorkerArrivalListItem,
    edge?: "prev",
  ): OverviewCursor => ({
    scope,
    lane: "returns",
    date: item.date,
    id: item.id,
    ...(edge ? { edge } : {}),
  });

  return {
    count: countRows[0]?.count ?? 0,
    slice: {
      arrivals,
      workerNames,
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
    if (criteria.lane === "stock") {
      const result = await queryRawLane(
        db,
        criteria.company,
        words,
        scope,
        OVERVIEW_LANE_BATCH,
        cursor?.lane === "stock" ? cursor : undefined,
      );
      return {
        lane: "stock",
        count: result.summary.actionable,
        raw: result.slice,
      };
    }
    if (criteria.lane === "job") {
      const result = await queryJobLane(
        db,
        criteria.company,
        words,
        scope,
        OVERVIEW_LANE_BATCH,
        cursor?.lane === "job" ? cursor : undefined,
      );
      return {
        lane: "job",
        count: result.count,
        job: result.slice,
      };
    }
    const result = await queryReturnsLane(
      db,
      criteria.company,
      words,
      scope,
      OVERVIEW_LANE_BATCH,
      cursor?.lane === "returns" ? cursor : undefined,
    );
    return {
      lane: "returns",
      count: result.count,
      returns: result.slice,
    };
  }

  const [ordersData, rawData, jobData, returnsData] = await Promise.all([
    allowed.orders
      ? queryOrdersLane(
          db,
          criteria.company,
          words,
          scope,
          OVERVIEW_INITIAL_BATCH,
        )
      : Promise.resolve(null),
    allowed.raw
      ? queryRawLane(db, criteria.company, words, scope, OVERVIEW_INITIAL_BATCH)
      : Promise.resolve(null),
    allowed.job
      ? queryJobLane(db, criteria.company, words, scope, OVERVIEW_INITIAL_BATCH)
      : Promise.resolve(null),
    allowed.job
      ? queryReturnsLane(
          db,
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
      raw: rawData ? rawData.summary : null,
      ordersCount: ordersData ? ordersData.count : null,
      jobCount: jobData ? jobData.count : null,
      returnsCount: returnsData ? returnsData.count : null,
      missingBalances: jobData ? jobData.missingBalances : 0,
    },
    orders: ordersData ? ordersData.slice : null,
    raw: rawData ? rawData.slice : null,
    job: jobData ? jobData.slice : null,
    returns: returnsData ? returnsData.slice : null,
  };
}
