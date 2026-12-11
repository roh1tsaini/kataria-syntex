import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  jobSendRecordSchema,
  jobSendRequestHash,
} from "@kataria-syntex/shared/job-work";
import type {
  JobSend,
  JobSendCursor,
  JobSendInput,
  JobSendListCriteria,
  JobSendsPage,
  JobStock,
  JobVersion,
} from "@kataria-syntex/shared/job-work";
import { roundJobKg } from "@kataria-syntex/shared/job-work-core";
import { IN_HOUSE_PARTY_ID } from "@kataria-syntex/shared/master-kinds";
import {
  batches,
  colourProgramEntries,
  companies,
  parties,
  rawEntries,
  jobSends,
  jobSequences,
  jobWorkers,
  tareItems,
  colors,
  users,
} from "../db/schema";
import { workerSendBalances } from "../db/worker-returns";
import {
  containsWord,
  oppositeDirection,
  REGISTER_BATCH,
  registerAfter,
  registerBefore,
  registerOrder,
  registerWords,
} from "../lib/register-read";
import { type Database, type Db, type Transaction } from "../lib/db";
import { appendVersion, listVersions } from "../lib/history";
import { generateId } from "../lib/token";
import { tagPartyByUse } from "./masters";
import { RawStockError } from "./raw-stock-error";
import {
  loadLatestRawStockChecks,
  loadLockedRawStockCheck,
  resolveBatchRawStockSummary,
} from "./raw-stock";
import { JobWorkError, jobConeBatches } from "./job-work-calculations";
import { resolveSendBalance } from "./worker-send-balance";

export { JobWorkError } from "./job-work-calculations";

async function findAvailableJobBatches(db: Database, companyId: string) {
  const rows = await db
    .select({
      batch: batches,
      receiptId: rawEntries.id,
      date: rawEntries.date,
      bags: rawEntries.bags,
      cones: rawEntries.cones,
    })
    .from(batches)
    .innerJoin(rawEntries, eq(rawEntries.batchId, batches.id))
    .where(
      and(
        eq(batches.companyId, companyId),
        eq(batches.holderType, "factory"),
        eq(batches.holderId, companyId),
        eq(batches.stage, "raw"),
        isNull(batches.deletedAt),
        isNull(rawEntries.deletedAt),
      ),
    )
    .orderBy(desc(rawEntries.date));
  if (!rows.length) return [];
  const latestChecks = await loadLatestRawStockChecks(
    db,
    rows.map(({ batch }) => batch.id),
  );
  return rows.flatMap((row) => {
    const summary = resolveBatchRawStockSummary(
      row.batch,
      latestChecks.get(row.batch.id) ?? null,
    );
    if (
      summary.allMaterialMoved ||
      summary.requiresCheck ||
      summary.availableKg === 0
    )
      return [];
    return [{ ...row, availableKg: summary.availableKg }];
  });
}

/**
 * Boolean twin of findAvailableJobBatches: the Sent register only needs to
 * know whether any factory batch is available, so it reads just the columns
 * the stock resolver needs and stops at the first available batch instead
 * of resolving checks for the company's whole history.
 */
export async function hasAvailableJobStock(
  db: Database,
  companyId: string,
): Promise<boolean> {
  const rows = await db
    .select({
      id: batches.id,
      kg: batches.kg,
      allocatedKg: batches.allocatedKg,
      stockRevision: batches.stockRevision,
      quantityReviewRequired: batches.quantityReviewRequired,
      allMaterialMoved: batches.allMaterialMoved,
    })
    .from(batches)
    .innerJoin(rawEntries, eq(rawEntries.batchId, batches.id))
    .where(
      and(
        eq(batches.companyId, companyId),
        eq(batches.holderType, "factory"),
        eq(batches.holderId, companyId),
        eq(batches.stage, "raw"),
        isNull(batches.deletedAt),
        isNull(rawEntries.deletedAt),
      ),
    )
    .orderBy(desc(rawEntries.date));
  for (let start = 0; start < rows.length; start += 200) {
    const chunk = rows.slice(start, start + 200);
    const checks = await loadLatestRawStockChecks(
      db,
      chunk.map((row) => row.id),
    );
    for (const row of chunk) {
      const summary = resolveBatchRawStockSummary(
        row,
        checks.get(row.id) ?? null,
      );
      if (
        !summary.allMaterialMoved &&
        !summary.requiresCheck &&
        summary.availableKg !== 0
      )
        return true;
    }
  }
  return false;
}

/** Top-level register read: the two owner-name lookups run together. */
export async function listJobStock(
  db: Database,
  companyId: string,
): Promise<JobStock[]> {
  const availableRows = await findAvailableJobBatches(db, companyId);
  if (!availableRows.length) return [];
  const ownerIds = [
    ...new Set(availableRows.map(({ batch }) => batch.ownerId)),
  ];
  // Owner names are independent reads, so they run together.
  const [companyRows, partyRows] = await Promise.all([
    db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(inArray(companies.id, ownerIds)),
    db
      .select({ id: parties.id, name: parties.name })
      .from(parties)
      .where(inArray(parties.id, ownerIds)),
  ]);
  const companyNames = new Map(companyRows.map((r) => [r.id, r.name]));
  const partyNames = new Map(partyRows.map((r) => [r.id, r.name]));
  return availableRows.map(
    ({ batch, receiptId, date, bags, cones, availableKg }) => ({
      id: batch.id,
      receiptId,
      lotNo: batch.lotNo,
      denier: batch.denier,
      ownerId: batch.ownerId,
      ownerType: batch.ownerType === "party" ? "party" : "company",
      ownerName:
        (batch.ownerType === "party" ? partyNames : companyNames).get(
          batch.ownerId,
        ) ?? "Unknown owner",
      availableKg,
      bags,
      cones,
      date,
    }),
  );
}

/** A missing scoped record is unknown; it never proves a write did not commit. */
export async function findJobSendCreate(
  db: Db,
  companyId: string,
  userId: string,
  id: string,
  hash: string,
): Promise<
  | { status: "unknown" | "conflict" }
  | { status: "committed"; requestHash: string; send: JobSend }
> {
  const [row] = await db
    .select({ requestHash: jobSends.requestHash, data: jobSends.data })
    .from(jobSends)
    .where(
      and(
        eq(jobSends.id, id),
        eq(jobSends.companyId, companyId),
        eq(jobSends.userId, userId),
      ),
    );
  if (!row) return { status: "unknown" };
  if (row.requestHash !== hash) return { status: "conflict" };
  const send = jobSendRecordSchema.parse(JSON.parse(row.data));
  if (send.id !== id || send.companyId !== companyId)
    throw new Error("Invalid saved send");
  return { status: "committed", requestHash: row.requestHash, send };
}

/** One send scoped to its company, parsed from the stored record. */
export async function readJobSend(
  db: Db,
  companyId: string,
  id: string,
): Promise<JobSend | null> {
  const [row] = await db
    .select({ data: jobSends.data })
    .from(jobSends)
    .where(and(eq(jobSends.id, id), eq(jobSends.companyId, companyId)));
  return row ? jobSendRecordSchema.parse(JSON.parse(row.data)) : null;
}

export async function listJobSendsRegister(
  db: Database,
  criteria: JobSendListCriteria,
  scope: string,
  cursor?: JobSendCursor,
): Promise<JobSendsPage> {
  const { company, q, workerId, status, sort, direction } = criteria;
  const reverse = Boolean(cursor && cursor.edge === "prev");
  const companyFilter = eq(jobSends.companyId, company);
  const workerNameExpr = sql<string>`coalesce(nullif(json_unquote(json_extract(${jobSends.data}, '$.workerName')), ''), ${parties.name}, '')`;
  const sentKgExpr = sql<number>`coalesce(${workerSendBalances.sentNetKg}, cast(json_extract(${jobSends.data}, '$.netKg') as double))`;
  const pendingGramsExpr = sql<number | null>`case
    when ${workerSendBalances.closedAt} is not null then 0
    when coalesce(${workerSendBalances.unknownReturnCount}, 0) > 0
      or coalesce(${workerSendBalances.unknownMissingSettlementCount}, 0) > 0 then null
    else greatest(0, greatest(0, round(${sentKgExpr} * 1000) - round(coalesce(${workerSendBalances.receivedKnownNetKg}, 0) * 1000)) - round(coalesce(${workerSendBalances.settledMissingKnownNetKg}, 0) * 1000))
  end`;
  const criteriaFilter = and(
    workerId ? eq(jobSends.workerId, workerId) : undefined,
    status === "pending"
      ? isNull(workerSendBalances.closedAt)
      : status === "completed"
        ? isNotNull(workerSendBalances.closedAt)
        : undefined,
    ...registerWords(q).map((word) =>
      containsWord(
        word,
        workerNameExpr,
        jobSends.number,
        sql`json_unquote(json_extract(${jobSends.data}, '$.lotNo'))`,
        sql`json_unquote(json_extract(${jobSends.data}, '$.ownerName'))`,
        sql`json_unquote(json_extract(${jobSends.data}, '$.denier'))`,
        sql`json_extract(${jobSends.data}, '$.rows[*].colorName')`,
        sql`json_extract(${jobSends.data}, '$.rows[*].deliveryPartyName')`,
        sql`json_extract(${jobSends.data}, '$.rows[*].brokerName')`,
        sql`json_unquote(json_extract(${jobSends.data}, '$.remarks'))`,
      ),
    ),
  );
  const sortField = {
    date: jobSends.date,
    workerName: sql<string>`lower(${workerNameExpr})`,
    pendingKg: pendingGramsExpr,
  }[sort];
  const cursorCondition = (() => {
    if (!cursor) return undefined;
    const value = sort === "date" ? cursor.date : (cursor.value ?? null);
    const tie = reverse
      ? or(
          sql`${jobSends.createdAt} > ${cursor.createdAt}`,
          and(
            eq(jobSends.createdAt, cursor.createdAt),
            lt(jobSends.id, cursor.id),
          ),
        )
      : or(
          sql`${jobSends.createdAt} < ${cursor.createdAt}`,
          and(
            eq(jobSends.createdAt, cursor.createdAt),
            gt(jobSends.id, cursor.id),
          ),
        );
    return reverse
      ? registerBefore(sortField, direction, value, tie, sort === "pendingKg")
      : registerAfter(sortField, direction, value, tie, sort === "pendingKg");
  })();

  // The total counts the whole company register; every other figure counts
  // only rows passing worker, status, and search, so that predicate belongs
  // in WHERE. Both queries keep the original joins and aggregates, with the
  // criteria gate dropped from the matching one.
  const [found, totals, matched, workers, stockAvailable] = await Promise.all([
    db
      .select({
        data: jobSends.data,
        cursorValue: sql<string | number | null>`${sortField}`,
      })
      .from(jobSends)
      .leftJoin(parties, eq(parties.id, jobSends.workerId))
      .leftJoin(workerSendBalances, eq(workerSendBalances.sendId, jobSends.id))
      .where(and(companyFilter, criteriaFilter, cursorCondition))
      .orderBy(
        ...(reverse
          ? [
              ...(sort === "pendingKg" ? [desc(isNull(sortField))] : []),
              ...registerOrder(sortField, oppositeDirection(direction)),
              asc(jobSends.createdAt),
              desc(jobSends.id),
            ]
          : [
              ...registerOrder(sortField, direction, sort === "pendingKg"),
              desc(jobSends.createdAt),
              asc(jobSends.id),
            ]),
      )
      .limit(REGISTER_BATCH + 1),
    db
      .select({ total: count() })
      .from(jobSends)
      .leftJoin(parties, eq(parties.id, jobSends.workerId))
      .leftJoin(workerSendBalances, eq(workerSendBalances.sendId, jobSends.id))
      .where(companyFilter),
    db
      .select({
        count: count(),
        openCount:
          sql<number>`count(case when ${workerSendBalances.closedAt} is null then 1 end)`.mapWith(
            Number,
          ),
        closedCount:
          sql<number>`count(case when ${workerSendBalances.closedAt} is not null then 1 end)`.mapWith(
            Number,
          ),
        knownPendingKg:
          sql<number>`round(coalesce(sum(case when ${workerSendBalances.closedAt} is null and ${pendingGramsExpr} is not null then ${pendingGramsExpr} end), 0) / 1000, 3)`.mapWith(
            Number,
          ),
        unweighedPending:
          sql<number>`count(case when ${workerSendBalances.closedAt} is null and ${pendingGramsExpr} is null then 1 end)`.mapWith(
            Number,
          ),
        openWorkers:
          sql<number>`count(distinct case when ${workerSendBalances.closedAt} is null then ${jobSends.workerId} end)`.mapWith(
            Number,
          ),
      })
      .from(jobSends)
      .leftJoin(parties, eq(parties.id, jobSends.workerId))
      .leftJoin(workerSendBalances, eq(workerSendBalances.sendId, jobSends.id))
      .where(and(companyFilter, criteriaFilter)),
    cursor
      ? []
      : db
          .selectDistinct({ id: jobSends.workerId, name: workerNameExpr })
          .from(jobSends)
          .leftJoin(parties, eq(parties.id, jobSends.workerId))
          .where(companyFilter),
    hasAvailableJobStock(db, company),
  ]);

  const hasMore = found.length > REGISTER_BATCH;
  const pageRows = reverse
    ? found.slice(0, REGISTER_BATCH).reverse()
    : found.slice(0, REGISTER_BATCH);
  const parsed = pageRows.map((row) => ({
    send: jobSendRecordSchema.parse(JSON.parse(row.data)),
    cursorValue: row.cursorValue,
  }));
  const firstRow = parsed[0];
  const lastRow = parsed.at(-1);
  const makeCursor = (
    item: (typeof parsed)[number],
    edge?: "prev",
  ): JobSendCursor => ({
    scope,
    id: item.send.id,
    date: item.send.date,
    createdAt: item.send.createdAt,
    ...(sort === "date" ? {} : { value: item.cursorValue }),
    ...(edge ? { edge } : {}),
  });
  const stats = {
    total: totals[0]?.total ?? 0,
    count: matched[0]?.count ?? 0,
    openCount: matched[0]?.openCount ?? 0,
    closedCount: matched[0]?.closedCount ?? 0,
    knownPendingKg: matched[0]?.knownPendingKg ?? 0,
    unweighedPending: matched[0]?.unweighedPending ?? 0,
    openWorkers: matched[0]?.openWorkers ?? 0,
  };
  // Balances ride along with the page: the sends are already parsed above,
  // so only the projection rows load here and no send row is read twice.
  // The register then spends one round trip per page, not a waterfall.
  const projections =
    parsed.length > 0
      ? await db
          .select()
          .from(workerSendBalances)
          .where(
            inArray(
              workerSendBalances.sendId,
              parsed.map((item) => item.send.id),
            ),
          )
      : [];
  const projectionById = new Map(projections.map((row) => [row.sendId, row]));
  const balances = Object.fromEntries(
    parsed.map((item) => [
      item.send.id,
      resolveSendBalance(item.send, projectionById.get(item.send.id) ?? null),
    ]),
  );
  return {
    sends: parsed.map((item) => item.send),
    balances,
    summary: { ...stats, hasAvailableStock: stockAvailable },
    workers: cursor
      ? undefined
      : workers
          .filter((worker) => worker.id && worker.name)
          .sort((a, b) => a.name.localeCompare(b.name)),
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
  };
}

export async function jobHistory(
  db: Db,
  companyId: string,
  id: string,
): Promise<JobVersion[]> {
  const exists = await db
    .select({ id: jobSends.id })
    .from(jobSends)
    .where(and(eq(jobSends.id, id), eq(jobSends.companyId, companyId)));
  if (!exists[0]) throw new JobWorkError("not_found");
  return (await listVersions(db, "job_send", id)).map((row) => ({
    version: row.version,
    kind: row.kind === "create" ? "create" : "edit",
    byName: row.byName ?? "Unknown",
    at: row.at,
    data: jobSendRecordSchema.parse(JSON.parse(row.data)),
    before:
      row.beforeData === null
        ? undefined
        : row.beforeData === "null"
          ? null
          : jobSendRecordSchema.parse(JSON.parse(row.beforeData)),
  }));
}

/** Signed-in name for the audit line when the caller did not carry it. */
async function readAuthor(tx: Transaction, userId: string) {
  const [author] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, userId));
  return author ?? null;
}

/** Both tare weights in one statement; each id is still checked against its own type. */
async function tareSnapshots(
  tx: Transaction,
  tubeId: string | null,
  bagId: string | null,
) {
  const ids = [...new Set([tubeId, bagId].filter((id) => id !== null))];
  if (!ids.length) return { tube: null, bag: null };
  const rows = await tx
    .select({
      id: tareItems.id,
      name: tareItems.name,
      type: tareItems.type,
      grams: tareItems.grams,
    })
    .from(tareItems)
    .where(
      and(
        inArray(tareItems.id, ids),
        eq(tareItems.active, 1),
        isNull(tareItems.deletedAt),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const pick = (id: string | null, type: "tube" | "bag") => {
    if (id === null) return null;
    const row = byId.get(id);
    if (!row || row.type !== type || row.grams === null || row.grams <= 0)
      throw new JobWorkError("invalid_job_work");
    return { name: row.name, grams: row.grams };
  };
  return { tube: pick(tubeId, "tube"), bag: pick(bagId, "bag") };
}

async function colorNames(tx: Transaction, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((id) => id !== null))];
  if (unique.length === 0) return new Map<string, string>();
  // Names and codes only: the recipe JSON stays out of the send transaction.
  const rows = await tx
    .select({ id: colors.id, name: colors.name, code: colors.code })
    .from(colors)
    .where(and(inArray(colors.id, unique), isNull(colors.deletedAt)));
  if (rows.length !== unique.length) throw new JobWorkError("invalid_job_work");
  return new Map(
    rows.map((row) => [
      row.id,
      row.code ? `${row.name}-${row.code}` : row.name,
    ]),
  );
}

export async function issueJobSend(
  db: Database,
  input: JobSendInput,
  auth: AuthContext,
  authorName?: string,
): Promise<JobSend> {
  const hash = await jobSendRequestHash(input);
  const userId = auth.userId;
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    // Serialize number allocation and retries, including the first number for a company.
    const [company] = await tx
      .select({
        id: companies.id,
        name: companies.name,
        address: companies.address,
        gstin: companies.gstin,
        pan: companies.pan,
        mobile: companies.mobile,
        terms: companies.terms,
      })
      .from(companies)
      .where(
        and(eq(companies.id, input.companyId), isNull(companies.deletedAt)),
      )
      .for("update");
    if (!company) throw new JobWorkError("not_found");
    const [existing] = await tx
      .select({
        id: jobSends.id,
        companyId: jobSends.companyId,
        userId: jobSends.userId,
        requestHash: jobSends.requestHash,
        data: jobSends.data,
      })
      .from(jobSends)
      .where(eq(jobSends.id, input.id))
      .for("update");
    if (existing) {
      if (
        existing.companyId !== input.companyId ||
        existing.requestHash !== hash ||
        existing.userId !== userId
      )
        throw new JobWorkError("job_work_conflict");
      return jobSendRecordSchema.parse(JSON.parse(existing.data));
    }
    if (input.workerId === IN_HOUSE_PARTY_ID)
      throw new JobWorkError("invalid_job_work");
    const [worker] = await tx
      .select({
        id: parties.id,
        name: parties.name,
        address: parties.address,
        gstin: parties.gstin,
      })
      .from(parties)
      .where(and(eq(parties.id, input.workerId), isNull(parties.deletedAt)))
      .for("update");
    const [settings] = await tx
      .select({
        capacityCones: jobWorkers.capacityCones,
        alertDays: jobWorkers.alertDays,
      })
      .from(jobWorkers)
      .where(eq(jobWorkers.partyId, input.workerId));
    const [source] = await tx
      .select({
        id: batches.id,
        ownerId: batches.ownerId,
        ownerType: batches.ownerType,
        lotNo: batches.lotNo,
        denier: batches.denier,
        kg: batches.kg,
        allocatedKg: batches.allocatedKg,
        allMaterialMoved: batches.allMaterialMoved,
        quantityReviewRequired: batches.quantityReviewRequired,
        stockRevision: batches.stockRevision,
      })
      .from(batches)
      .where(
        and(
          eq(batches.id, input.sourceBatchId),
          eq(batches.companyId, input.companyId),
          eq(batches.holderType, "factory"),
          eq(batches.holderId, input.companyId),
          eq(batches.stage, "raw"),
          isNull(batches.deletedAt),
        ),
      )
      .for("update");
    const [raw] = await tx
      .select({ date: rawEntries.date })
      .from(rawEntries)
      .where(
        and(
          eq(rawEntries.batchId, input.sourceBatchId),
          isNull(rawEntries.deletedAt),
        ),
      );
    if (!worker || !source || !raw || input.date < raw.date)
      throw new JobWorkError("invalid_job_work");
    const stock = resolveBatchRawStockSummary(
      source,
      await loadLockedRawStockCheck(tx, source.id),
    );
    if (stock.requiresCheck) throw new RawStockError("stock_check_required");
    if (stock.allMaterialMoved) throw new JobWorkError("stock_unavailable");
    const { tube: tubeTare, bag: bagTare } = await tareSnapshots(
      tx,
      input.tubeTareId,
      input.bagTareId,
    );
    const lessKg = roundJobKg(
      input.manualLessKg ??
        ((input.cones ?? 0) * (tubeTare?.grams ?? 0) +
          input.bags * (bagTare?.grams ?? 0)) /
          1000,
    );
    const grossKg = roundJobKg(input.grossKg);
    const netKg = roundJobKg(grossKg - lessKg);
    const allowanceKg =
      input.allowanceKg == null ? null : roundJobKg(input.allowanceKg);
    if (
      netKg < 0.001 ||
      (input.manualLessKg === null &&
        ((input.cones !== null && !tubeTare) || (input.bags > 0 && !bagTare)))
    )
      throw new JobWorkError("invalid_job_work");
    if (stock.availableKg !== null && input.allMaterialMoved)
      throw new JobWorkError("invalid_job_work");
    if (
      stock.availableKg !== null &&
      Math.round(netKg * 1000) > Math.round(stock.availableKg * 1000)
    )
      throw new JobWorkError("stock_unavailable");
    if (
      !Number.isSafeInteger(source.stockRevision) ||
      source.stockRevision < 1 ||
      source.stockRevision >= Number.MAX_SAFE_INTEGER
    )
      throw new RawStockError("stock_revision_conflict");
    const capacityCones = settings?.capacityCones ?? null;
    const coneBatches = jobConeBatches(input.cones, capacityCones);
    if (
      input.colorIds.length !== 1 &&
      input.colorIds.length !== coneBatches.length
    )
      throw new JobWorkError("invalid_job_work");
    if (input.material === "soft" && input.colorIds.some((id) => id === null))
      throw new JobWorkError("invalid_job_work");
    const [sequence] = await tx
      .select()
      .from(jobSequences)
      .where(eq(jobSequences.companyId, company.id))
      .for("update");
    const serial = sequence?.nextNumber ?? 1;
    const number = `JW1-${serial}`;
    if (number.length > 16 || serial >= 2_147_483_647)
      throw new JobWorkError("invalid_job_work");
    if (sequence)
      await tx
        .update(jobSequences)
        .set({ nextNumber: serial + 1 })
        .where(eq(jobSequences.companyId, company.id));
    else
      await tx
        .insert(jobSequences)
        .values({ companyId: company.id, nextNumber: serial + 1 });
    // The route already holds the signed-in name; only a caller without it
    // (the demo shell and the transaction tests) reads the row again.
    const author =
      authorName === undefined ? await readAuthor(tx, userId) : null;
    const [owner] =
      source.ownerType === "party"
        ? await tx
            .select({ name: parties.name })
            .from(parties)
            .where(eq(parties.id, source.ownerId))
        : await tx
            .select({ name: companies.name })
            .from(companies)
            .where(eq(companies.id, source.ownerId));
    const now = new Date().toISOString();
    const send: JobSend = {
      id: input.id,
      companyId: company.id,
      number,
      date: input.date,
      workerId: worker.id,
      workerName: worker.name,
      workerAddress: worker.address,
      workerGstin: worker.gstin,
      companyName: company.name,
      companyAddress: company.address,
      companyGstin: company.gstin,
      companyPan: company.pan,
      companyMobile: company.mobile,
      companyTerms: company.terms,
      ownerId: source.ownerId,
      ownerType: source.ownerType === "party" ? "party" : "company",
      ownerName: owner?.name ?? "Unknown owner",
      sourceBatchId: source.id,
      lotNo: source.lotNo,
      denier: source.denier,
      material: input.material,
      grossKg,
      lessKg,
      netKg,
      ...(allowanceKg !== null ? { allowanceKg } : {}),
      allMaterialMoved: input.allMaterialMoved,
      bags: input.bags,
      cones: input.cones,
      capacityCones,
      alertDays: settings?.alertDays ?? null,
      tubeTare,
      bagTare,
      manualLess: input.manualLessKg !== null,
      remarks: input.remarks,
      byName: authorName ?? author?.name ?? "Unknown",
      createdAt: now,
      rows: [],
    };
    const plannedColors = await colorNames(tx, input.colorIds);
    const planPartyIds = [
      ...new Set(
        (input.colorPlans ?? []).flatMap((plan) =>
          [plan.deliveryPartyId, plan.brokerId].filter(
            (id): id is string => id !== null,
          ),
        ),
      ),
    ];
    const planPartyNames = new Map<string, string>();
    if (planPartyIds.length) {
      const partyRows = await tx
        .select({ id: parties.id, name: parties.name })
        .from(parties)
        .where(
          and(inArray(parties.id, planPartyIds), isNull(parties.deletedAt)),
        );
      if (partyRows.length !== planPartyIds.length)
        throw new JobWorkError("invalid_job_work");
      for (const partyRow of partyRows) {
        planPartyNames.set(partyRow.id, partyRow.name);
      }
    }
    const programRows: (typeof colourProgramEntries.$inferInsert)[] = [];
    for (const [index, cones] of coneBatches.entries()) {
      const colorId =
        input.colorIds.length === 1
          ? (input.colorIds[0] ?? null)
          : (input.colorIds[index] ?? null);
      const color = colorId === null ? null : plannedColors.get(colorId);
      if (color === undefined) throw new JobWorkError("invalid_job_work");
      const plan =
        input.colorPlans &&
        (input.colorPlans.length === 1
          ? index === 0
            ? input.colorPlans[0]
            : undefined
          : input.colorPlans[index]);
      const plannedKg =
        plan?.plannedKg != null ? roundJobKg(plan.plannedKg) : null;
      const deliveryPartyId = plan?.deliveryPartyId ?? null;
      const deliveryPartyName = deliveryPartyId
        ? (planPartyNames.get(deliveryPartyId) ?? null)
        : null;
      const brokerId = plan?.brokerId ?? null;
      const brokerName = brokerId
        ? (planPartyNames.get(brokerId) ?? null)
        : null;
      const rowId = generateId();
      send.rows.push({
        id: rowId,
        colorId,
        colorName: color,
        cones,
        ...(plannedKg !== null ? { plannedKg } : {}),
        ...(deliveryPartyId ? { deliveryPartyId, deliveryPartyName } : {}),
        ...(brokerId ? { brokerId, brokerName } : {}),
      });
      if (plannedKg !== null) {
        programRows.push({
          id: generateId(),
          companyId: company.id,
          date: send.date,
          sendId: send.id,
          sendRowId: rowId,
          workerId: worker.id,
          denier: source.denier,
          colorId,
          deliveryPartyId,
          brokerId,
          plannedKg,
          notes: input.remarks,
          createdBy: userId,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
      }
    }
    await tx
      .update(batches)
      .set({
        allocatedKg: roundJobKg(source.allocatedKg + netKg),
        allMaterialMoved: input.allMaterialMoved ? 1 : source.allMaterialMoved,
        stockRevision: source.stockRevision + 1,
        updatedAt: now,
      })
      .where(eq(batches.id, source.id));
    await tx.insert(jobSends).values({
      id: send.id,
      companyId: company.id,
      workerId: worker.id,
      sourceBatchId: source.id,
      number,
      requestHash: hash,
      date: send.date,
      allowanceKg,
      data: JSON.stringify(send),
      userId,
      createdAt: now,
    });
    if (programRows.length)
      await tx.insert(colourProgramEntries).values(programRows);
    await tagPartyByUse(tx, worker.id, "job worker", userId);
    await appendVersion(tx, {
      entity: "job_send",
      recordId: send.id,
      kind: "create",
      before: null,
      data: send,
      userId,
    });
    return send;
  });
}
