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
  lte,
  ne,
  notExists,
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
} from "@kataria-syntex/shared/overview";
import { workerArrivalDisplayNetKg } from "@kataria-syntex/shared/worker-arrival";
import type {
  OverviewCriteria,
  OverviewCursor,
  OverviewLane,
  OverviewLanePage,
  OverviewResponse,
} from "@kataria-syntex/shared/overview";
import type {
  RawStockCheckSnapshot,
  RawStockSummary,
} from "@kataria-syntex/shared/raw-stock";
import type { WorkerArrivalListItem } from "@kataria-syntex/shared/worker-arrival";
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
import {
  parseRawStockEvidenceRow,
  rawStockCheckSnapshot,
  rawStockEvidence,
} from "../db/raw-stock-evidence";
import {
  workerArrivals,
  workerReturnOutputs,
  workerSendBalances,
} from "../db/worker-returns";
import type { Database } from "../lib/db";
import { containsWord, registerWords } from "../lib/register-read";
import { hydrateOrdersConcurrent } from "./orders";
import {
  type JoinedRawEntry,
  entryOwner,
  joinedWithOwner,
  ownerCompany,
  ownerParty,
  toEntry,
} from "./raw-material-data";
import { resolveBatchRawStockSummary, type RawStockBatch } from "./raw-stock";
import { readWorkerSendBalances } from "./worker-send-balance";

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

type RawLaneCursor = Extract<OverviewCursor, { lane: "stock" }>;
type RawLaneRow = JoinedRawEntry & {
  ownerCompanyId: string | null;
  ownerCompanyName: string | null;
  ownerPartyId: string | null;
  ownerPartyName: string | null;
  checkId: string | null;
  checkBatchId: string | null;
  checkStockRevision: number | null;
  checkUserId: string | null;
  checkAt: string | null;
  checkEvidence: string | null;
};

/**
 * The retained physical check for a receipt. The anti-join keeps the newest
 * revision, and the unique revision index makes that at most one row, so the
 * lane reads the same latest observation as the register without a second
 * query per scan batch.
 */
const laneCheck = alias(rawStockEvidence, "lane_check");
const olderLaneCheck = alias(rawStockEvidence, "older_lane_check");

function latestLaneCheck(db: Database) {
  return and(
    eq(laneCheck.batchId, batches.id),
    eq(laneCheck.kind, "physical_check"),
    notExists(
      db
        .select({ id: olderLaneCheck.id })
        .from(olderLaneCheck)
        .where(
          and(
            eq(olderLaneCheck.batchId, laneCheck.batchId),
            eq(olderLaneCheck.kind, "physical_check"),
            gt(olderLaneCheck.stockRevision, laneCheck.stockRevision),
          ),
        ),
    ),
  );
}

/** Whole grams, because the shared resolver compares stock in integer grams. */
const receiptGrams = sql`round(${batches.kg} * 1000)`;
const allocatedGrams = sql`round(${batches.allocatedKg} * 1000)`;
/** Check weights live in the evidence document and round to grams the same way. */
const checkRemainingGrams = sql`round(cast(json_unquote(json_extract(${laneCheck.evidence}, '$.remainingKg')) as decimal(20, 3)) * 1000)`;
const checkAllocatedGrams = sql`round(cast(json_unquote(json_extract(${laneCheck.evidence}, '$.allocatedKgAtCheck')) as decimal(20, 3)) * 1000)`;

/**
 * Register order is date, then createdAt, with the id ordering oldest first, so
 * these bounds repeat that order for the keyset cursor. Older first: the next
 * page continues past the cursor.
 */
function rawLaneOlderThan(cursor: RawLaneCursor) {
  return or(
    lt(rawEntries.date, cursor.date),
    and(
      eq(rawEntries.date, cursor.date),
      or(
        lt(rawEntries.createdAt, cursor.createdAt),
        and(
          eq(rawEntries.createdAt, cursor.createdAt),
          gt(rawEntries.id, cursor.id),
        ),
      ),
    ),
  );
}

/** Rows the register lists before the cursor: the previous, newer page. */
function rawLaneNewerThan(cursor: RawLaneCursor) {
  return or(
    gt(rawEntries.date, cursor.date),
    and(
      eq(rawEntries.date, cursor.date),
      or(
        gt(rawEntries.createdAt, cursor.createdAt),
        and(
          eq(rawEntries.createdAt, cursor.createdAt),
          lt(rawEntries.id, cursor.id),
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
    .select({
      ...joinedWithOwner,
      checkId: laneCheck.id,
      checkBatchId: laneCheck.batchId,
      checkStockRevision: laneCheck.stockRevision,
      checkUserId: laneCheck.userId,
      checkAt: laneCheck.at,
      checkEvidence: laneCheck.evidence,
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
    .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
    .leftJoin(laneCheck, latestLaneCheck(db));
}

/**
 * SQL twin of `resolveBatchRawStockSummary` plus `isRawLaneActionable`, so the
 * count and the page keep exactly the receipts the shared resolver keeps:
 * a check newer than the receipt revision is supplied but invalid; a negative
 * allocation always needs a check; a current check drops the receipt once its
 * remainder is used up and needs a check once the allocation moved past it or a
 * review flag outran the check revision; without a check, a review flag needs a
 * check, an unknown weight stays until someone weighs it, and a negative paper
 * balance needs a check.
 */
function rawLaneActionable() {
  const allocationDelta = sql`(${allocatedGrams} - ${checkAllocatedGrams})`;
  const paperBalance = sql`(${receiptGrams} - ${allocatedGrams})`;
  return or(
    gt(laneCheck.stockRevision, batches.stockRevision),
    // Compared in whole grams, exactly as the shared resolver compares it, so a
    // paper allocation below zero cannot round its way out of needing a check.
    sql`${allocatedGrams} < 0`,
    and(
      lte(laneCheck.stockRevision, batches.stockRevision),
      or(
        sql`${allocationDelta} < 0`,
        sql`${allocationDelta} > ${checkRemainingGrams}`,
        and(
          ne(batches.quantityReviewRequired, 0),
          ne(laneCheck.stockRevision, batches.stockRevision),
        ),
        and(
          eq(batches.allMaterialMoved, 0),
          sql`${allocationDelta} < ${checkRemainingGrams}`,
        ),
      ),
    ),
    and(
      isNull(laneCheck.id),
      or(
        ne(batches.quantityReviewRequired, 0),
        and(isNull(batches.kg), eq(batches.allMaterialMoved, 0)),
        and(isNotNull(batches.kg), sql`${paperBalance} < 0`),
        and(
          isNotNull(batches.kg),
          eq(batches.allMaterialMoved, 0),
          sql`${paperBalance} > 0`,
        ),
      ),
    ),
  );
}

/** The latest check the lane joined, parsed the way the register reads it. */
function rawLaneCheck(row: RawLaneRow): RawStockCheckSnapshot | null {
  if (
    row.checkId === null ||
    row.checkBatchId === null ||
    row.checkStockRevision === null ||
    row.checkUserId === null ||
    row.checkAt === null ||
    row.checkEvidence === null
  )
    return null;
  return rawStockCheckSnapshot(
    parseRawStockEvidenceRow({
      id: row.checkId,
      batchId: row.checkBatchId,
      kind: "physical_check",
      stockRevision: row.checkStockRevision,
      userId: row.checkUserId,
      at: row.checkAt,
      evidence: row.checkEvidence,
    }),
  );
}

/**
 * Home's stock summary for one receipt, from its weight, its paper allocation and
 * its latest check. `allocatedKg` is a cumulative movement counter that a receipt
 * correction can push below zero, and the response schema bounds it at zero, so
 * the shared resolver refuses such a row. The lane still shows it: nothing is
 * available and a check is pending, and the paper remainder reads unknown rather
 * than the larger-than-receipt number the negative allocation would produce.
 * A check newer than the receipt revision belongs to a later edit: the shaped
 * branch reports it as absent, and the shared resolver needs it raw to treat it
 * as supplied but invalid, which is what keeps such a receipt actionable.
 */
export function rawLaneStockSummary(
  batch: RawStockBatch,
  latestCheck: RawStockCheckSnapshot | null,
): RawStockSummary {
  if (batch.allocatedKg < 0) {
    const check =
      latestCheck && latestCheck.stockRevision > batch.stockRevision
        ? null
        : latestCheck;
    return {
      stockRevision: batch.stockRevision,
      receiptKg: batch.kg,
      allocatedKg: 0,
      receiptRemainingKg: null,
      availableKg: 0,
      requiresCheck: true,
      allMaterialMoved: batch.allMaterialMoved !== 0,
      latestCheck: check,
      differenceKg: null,
    };
  }
  return resolveBatchRawStockSummary(batch, latestCheck);
}

/** Home's stock summary for one page row, from its receipt and latest check. */
function rawLaneStock(row: RawLaneRow): RawStockSummary {
  return rawLaneStockSummary(
    {
      stockRevision: row.stockRevision,
      kg: row.netKg,
      allocatedKg: row.allocatedKg,
      allMaterialMoved: row.allMaterialMoved,
      quantityReviewRequired: row.quantityReviewRequired,
    },
    rawLaneCheck(row),
  );
}

async function queryRawLane(
  db: Database,
  company: string,
  words: string[],
  scope: string,
  limit: number,
  cursor: Extract<OverviewCursor, { lane: "stock" }> | undefined,
  includeSummary: boolean,
) {
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const companyFilter = and(
    eq(batches.companyId, company),
    isNull(rawEntries.deletedAt),
    or(isNotNull(ownerCompany.id), isNotNull(ownerParty.id)),
  );
  // Paper can read finished while a retained physical check, a negative paper
  // balance or an unknown weight still needs attention: keep those candidates
  // and let the SQL twin of the shared resolver decide. The review flag is
  // compared the way that twin compares it, so any set flag stays a candidate.
  const candidate = or(
    ne(batches.quantityReviewRequired, 0),
    eq(batches.allMaterialMoved, 0),
    rawStockCheckExists(db),
    and(
      isNotNull(batches.kg),
      sql`round(${batches.kg} * 1000) < round(${batches.allocatedKg} * 1000)`,
    ),
    // Whole grams again, so the candidate set matches the resolver's answer.
    sql`${allocatedGrams} < 0`,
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
  const actionable = rawLaneActionable();
  const cursorCond = cursor
    ? reverse
      ? rawLaneNewerThan(cursor)
      : rawLaneOlderThan(cursor)
    : undefined;

  // Only the initial overview reads the whole-register summary figures;
  // lane pages read just the actionable count below, so they skip the
  // aggregation instead of computing and discarding it.
  const [summaryRows, countRows, rows] = await Promise.all([
    includeSummary
      ? db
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
              sql<number>`count(distinct ${rawEntries.supplierId})`.mapWith(
                Number,
              ),
          })
          .from(rawEntries)
          .innerJoin(batches, eq(batches.id, rawEntries.batchId))
          .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
          .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
          .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
          .where(companyFilter)
      : [],
    // Home and the lane header count every actionable receipt, so one grouped
    // query replaces a scan of the whole register.
    db
      .select({ count: count() })
      .from(rawEntries)
      .innerJoin(batches, eq(batches.id, rawEntries.batchId))
      .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
      .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
      .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
      .leftJoin(laneCheck, latestLaneCheck(db))
      .where(and(matchingCond, actionable)),
    rawLaneRows(db)
      .where(and(matchingCond, actionable, cursorCond))
      .orderBy(
        ...(reverse
          ? [
              asc(rawEntries.date),
              asc(rawEntries.createdAt),
              desc(rawEntries.id),
            ]
          : [
              desc(rawEntries.date),
              desc(rawEntries.createdAt),
              asc(rawEntries.id),
            ]),
      )
      .limit(limit + 1),
  ]);

  const hasMore = rows.length > limit;
  // Both directions read outwards from the cursor, so rows arrive nearest the
  // cursor first: the next page already reads newest first, and only the
  // previous page needs reversing.
  const pageRows: RawLaneRow[] = reverse
    ? rows.slice(0, limit).reverse()
    : rows.slice(0, limit);
  const entries = pageRows.flatMap((row) => {
    const owner = entryOwner(row);
    return owner ? [toEntry(row, owner)] : [];
  });
  const stock: Record<string, RawStockSummary> = {};
  for (const row of pageRows) stock[row.id] = rawLaneStock(row);
  const summary = {
    total: summaryRows[0]?.total ?? 0,
    actionable: countRows[0]?.count ?? 0,
    knownKg: summaryRows[0]?.knownKg ?? 0,
    unweighedCount: summaryRows[0]?.unweighedCount ?? 0,
    supplierCount: summaryRows[0]?.supplierCount ?? 0,
  };
  const first = pageRows[0];
  const last = pageRows.at(-1);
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
        false,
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
      ? queryRawLane(
          db,
          criteria.company,
          words,
          scope,
          OVERVIEW_INITIAL_BATCH,
          undefined,
          true,
        )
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
