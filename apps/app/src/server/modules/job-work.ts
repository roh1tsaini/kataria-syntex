import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  IN_HOUSE_PARTY_ID,
  jobSendRecordSchema,
  jobSendRequestHash,
  roundJobKg,
  type JobSend,
  type JobSendInput,
  type JobStock,
  type JobVersion,
} from "@kataria-syntex/shared";
import {
  batches,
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

export { JobWorkError } from "./job-work-calculations";

/** Top-level register read: the two owner-name lookups run together. */
export async function listJobStock(
  db: Database,
  companyId: string,
): Promise<JobStock[]> {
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
  const availableRows = rows.flatMap((row) => {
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
    .select()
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

export async function listJobSends(
  db: Db,
  companyId: string,
): Promise<JobSend[]> {
  const rows = await db
    .select({ data: jobSends.data })
    .from(jobSends)
    .where(eq(jobSends.companyId, companyId))
    .orderBy(desc(jobSends.date), desc(jobSends.createdAt));
  return rows.map((row) => jobSendRecordSchema.parse(JSON.parse(row.data)));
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

async function tareSnapshot(
  tx: Transaction,
  id: string | null,
  type: "tube" | "bag",
) {
  if (id === null) return null;
  const [row] = await tx
    .select()
    .from(tareItems)
    .where(
      and(
        eq(tareItems.id, id),
        eq(tareItems.type, type),
        eq(tareItems.active, 1),
        isNull(tareItems.deletedAt),
      ),
    );
  if (!row || row.grams === null || row.grams <= 0)
    throw new JobWorkError("invalid_job_work");
  return { name: row.name, grams: row.grams };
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
): Promise<JobSend> {
  const hash = await jobSendRequestHash(input);
  const userId = auth.userId;
  return businessTransaction(db, auth, "job_work.manage", async (tx) => {
    // Serialize number allocation and retries, including the first number for a company.
    const [company] = await tx
      .select()
      .from(companies)
      .where(
        and(eq(companies.id, input.companyId), isNull(companies.deletedAt)),
      )
      .for("update");
    if (!company) throw new JobWorkError("not_found");
    const [existing] = await tx
      .select()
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
      .select()
      .from(parties)
      .where(and(eq(parties.id, input.workerId), isNull(parties.deletedAt)))
      .for("update");
    const [settings] = await tx
      .select()
      .from(jobWorkers)
      .where(eq(jobWorkers.partyId, input.workerId));
    const [source] = await tx
      .select()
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
    const tubeTare = await tareSnapshot(tx, input.tubeTareId, "tube");
    const bagTare = await tareSnapshot(tx, input.bagTareId, "bag");
    const lessKg = roundJobKg(
      input.manualLessKg ??
        ((input.cones ?? 0) * (tubeTare?.grams ?? 0) +
          input.bags * (bagTare?.grams ?? 0)) /
          1000,
    );
    const grossKg = roundJobKg(input.grossKg);
    const netKg = roundJobKg(grossKg - lessKg);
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
    const [author] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId));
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
      allMaterialMoved: input.allMaterialMoved,
      bags: input.bags,
      cones: input.cones,
      capacityCones,
      alertDays: settings?.alertDays ?? null,
      tubeTare,
      bagTare,
      manualLess: input.manualLessKg !== null,
      remarks: input.remarks,
      byName: author?.name ?? "Unknown",
      createdAt: now,
      rows: [],
    };
    const plannedColors = await colorNames(tx, input.colorIds);
    for (const [index, cones] of coneBatches.entries()) {
      const colorId =
        input.colorIds.length === 1
          ? (input.colorIds[0] ?? null)
          : (input.colorIds[index] ?? null);
      const color = colorId === null ? null : plannedColors.get(colorId);
      if (color === undefined) throw new JobWorkError("invalid_job_work");
      send.rows.push({
        id: generateId(),
        colorId,
        colorName: color,
        cones,
      });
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
      data: JSON.stringify(send),
      userId,
      createdAt: now,
    });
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
