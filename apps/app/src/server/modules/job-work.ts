import { and, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  IN_HOUSE_PARTY_ID,
  jobSendRecordSchema,
  roundJobKg,
  type JobSend,
  type JobSendInput,
  type JobReceiptInput,
  type JobStock,
  type JobVersion,
} from "@kataria-syntex/shared";
import {
  batches,
  companies,
  parties,
  rawEntries,
  jobSends,
  jobReceipts,
  jobSequences,
  jobWorkers,
  movements,
  tareItems,
  colors,
  users,
} from "../db/schema";
import { type Database, type Db, type Transaction } from "../lib/db";
import { appendVersion, listVersions } from "../lib/history";
import { generateId } from "../lib/token";
import { tagPartyByUse } from "./masters";
import {
  JobWorkError,
  jobConeBatches,
  receiptAllocation,
  splitJobWeight,
} from "./job-work-calculations";

export { JobWorkError } from "./job-work-calculations";

async function requestHash(input: JobSendInput | JobReceiptInput) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(input)),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function listJobStock(
  db: Db,
  companyId: string,
): Promise<JobStock[]> {
  const rows = await db
    .select({ batch: batches, date: rawEntries.date })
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
        gt(batches.kg, batches.allocatedKg),
      ),
    )
    .orderBy(desc(rawEntries.date));
  if (!rows.length) return [];
  const ownerIds = [...new Set(rows.map(({ batch }) => batch.ownerId))];
  const companyNames = new Map(
    (
      await db
        .select({ id: companies.id, name: companies.name })
        .from(companies)
        .where(inArray(companies.id, ownerIds))
    ).map((r) => [r.id, r.name]),
  );
  const partyNames = new Map(
    (
      await db
        .select({ id: parties.id, name: parties.name })
        .from(parties)
        .where(inArray(parties.id, ownerIds))
    ).map((r) => [r.id, r.name]),
  );
  return rows.map(({ batch, date }) => ({
    id: batch.id,
    lotNo: batch.lotNo,
    denier: batch.denier,
    ownerId: batch.ownerId,
    ownerType: batch.ownerType === "party" ? "party" : "company",
    ownerName:
      (batch.ownerType === "party" ? partyNames : companyNames).get(
        batch.ownerId,
      ) ?? "Unknown owner",
    availableKg: roundJobKg(batch.kg - batch.allocatedKg),
    date,
  }));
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

async function colorName(tx: Transaction, id: string | null) {
  if (id === null) return null;
  const [row] = await tx
    .select()
    .from(colors)
    .where(and(eq(colors.id, id), isNull(colors.deletedAt)));
  if (!row) throw new JobWorkError("invalid_job_work");
  return row.code ? `${row.name}-${row.code}` : row.name;
}

export async function issueJobSend(
  db: Database,
  input: JobSendInput,
  auth: AuthContext,
): Promise<JobSend> {
  const hash = await requestHash(input);
  const userId = auth.userId;
  return businessTransaction(db, auth, async (tx) => {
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
    if (
      Math.round(netKg * 1000) >
      Math.round((source.kg - source.allocatedKg) * 1000)
    )
      throw new JobWorkError("stock_unavailable");
    const capacityCones = settings?.capacityCones ?? null;
    const coneBatches = jobConeBatches(input.cones, capacityCones);
    if (
      input.colorIds.length !== 1 &&
      input.colorIds.length !== coneBatches.length
    )
      throw new JobWorkError("invalid_job_work");
    if (input.material === "soft" && input.colorIds.some((id) => id === null))
      throw new JobWorkError("invalid_job_work");
    const weights = splitJobWeight(
      netKg,
      coneBatches.map((cones) => cones ?? 1),
    );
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
      bags: input.bags,
      cones: input.cones,
      capacityCones,
      alertDays: settings?.alertDays ?? null,
      kgBasis:
        settings?.kgBasis === "includes_tubes"
          ? "includes_tubes"
          : settings?.kgBasis === "excludes_tubes"
            ? "excludes_tubes"
            : "unknown",
      tubeTare,
      bagTare,
      manualLess: input.manualLessKg !== null,
      remarks: input.remarks,
      byName: author?.name ?? "Unknown",
      createdAt: now,
      rows: [],
      receipts: [],
    };
    let bagsAssigned = 0;
    for (const [index, cones] of coneBatches.entries()) {
      const kg = weights[index];
      if (kg === undefined) throw new JobWorkError("invalid_job_work");
      const colorId =
        input.colorIds.length === 1
          ? (input.colorIds[0] ?? null)
          : (input.colorIds[index] ?? null);
      const color = await colorName(tx, colorId);
      const batchId = generateId();
      const bagEnd = Math.round(
        (input.bags * (index + 1)) / coneBatches.length,
      );
      const bags = bagEnd - bagsAssigned;
      bagsAssigned = bagEnd;
      await tx.insert(batches).values({
        id: batchId,
        companyId: company.id,
        lotNo: null,
        ownerId: source.ownerId,
        ownerType: source.ownerType,
        holderId: worker.id,
        holderType: "party",
        stage: "job_worker",
        denier: source.denier,
        colorId,
        cones,
        kg,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(movements).values({
        id: generateId(),
        fromBatchId: source.id,
        toBatchId: batchId,
        entryId: send.id,
        type: "send",
        kg,
        stockKg: kg,
        cones,
        userId,
        at: now,
      });
      send.rows.push({
        id: batchId,
        batchId,
        colorId,
        colorName: color,
        cones,
        kg,
        bags,
        receivedCones: 0,
        coveredKg: 0,
      });
    }
    await tx
      .update(batches)
      .set({
        allocatedKg: roundJobKg(source.allocatedKg + netKg),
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

export async function receiveJobSend(
  db: Database,
  input: JobReceiptInput,
  auth: AuthContext,
): Promise<JobSend> {
  const hash = await requestHash(input);
  const userId = auth.userId;
  return businessTransaction(db, auth, async (tx) => {
    const [locked] = await tx
      .select()
      .from(jobSends)
      .where(
        and(
          eq(jobSends.id, input.sendId),
          eq(jobSends.companyId, input.companyId),
        ),
      )
      .for("update");
    if (!locked) throw new JobWorkError("not_found");
    const send = jobSendRecordSchema.parse(JSON.parse(locked.data));
    const beforeSend = structuredClone(send);
    const [existing] = await tx
      .select()
      .from(jobReceipts)
      .where(eq(jobReceipts.id, input.id))
      .for("update");
    if (existing) {
      if (
        existing.sendId !== send.id ||
        existing.requestHash !== hash ||
        existing.userId !== userId
      )
        throw new JobWorkError("job_work_conflict");
      return send;
    }
    if (input.date < send.date) throw new JobWorkError("invalid_job_work");
    const [author] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId));
    const now = new Date().toISOString();
    const receipt: JobSend["receipts"][number] = {
      id: input.id,
      date: input.date,
      challanNo: input.challanNo,
      byName: author?.name ?? "Unknown",
      rows: [],
      createdAt: now,
    };
    for (const inputRow of input.rows) {
      const row = send.rows.find((row) => row.id === inputRow.sendRowId);
      if (!row) throw new JobWorkError("invalid_job_work");
      const allocation = receiptAllocation(send, row, inputRow);
      const [source] = await tx
        .select()
        .from(batches)
        .where(and(eq(batches.id, row.batchId), isNull(batches.deletedAt)))
        .for("update");
      if (
        !source ||
        Math.round((source.kg - source.allocatedKg) * 1000) <
          Math.round(allocation.coveredKg * 1000)
      )
        throw new JobWorkError("job_work_conflict");
      const color = await colorName(tx, inputRow.colorId);
      const batchId = generateId();
      await tx.insert(batches).values({
        id: batchId,
        companyId: send.companyId,
        ownerId: send.ownerId,
        ownerType: send.ownerType,
        holderId: send.companyId,
        holderType: "factory",
        stage: "dyed",
        lotNo: inputRow.lotNo,
        denier: send.denier,
        colorId: inputRow.colorId,
        cones: allocation.cones,
        kg: allocation.stockKg,
        weightSupplied: Number(allocation.returnedKg !== null),
        createdAt: now,
        updatedAt: now,
      });
      await tx
        .update(batches)
        .set({
          allocatedKg: roundJobKg(source.allocatedKg + allocation.coveredKg),
          updatedAt: now,
        })
        .where(eq(batches.id, source.id));
      await tx.insert(movements).values({
        id: generateId(),
        fromBatchId: source.id,
        toBatchId: batchId,
        entryId: receipt.id,
        type: "receive",
        kg: allocation.coveredKg,
        stockKg: allocation.stockKg,
        cones: allocation.cones,
        userId,
        at: now,
      });
      row.coveredKg = roundJobKg(row.coveredKg + allocation.coveredKg);
      row.receivedCones += allocation.cones ?? 0;
      receipt.rows.push({
        ...allocation,
        sendRowId: row.id,
        batchId,
        colorId: inputRow.colorId,
        colorName: color,
        lotNo: inputRow.lotNo,
        colorChanged: inputRow.colorId !== row.colorId,
      });
    }
    send.receipts.push(receipt);
    await tx.insert(jobReceipts).values({
      id: receipt.id,
      sendId: send.id,
      requestHash: hash,
      date: receipt.date,
      data: JSON.stringify(receipt),
      userId,
      createdAt: now,
    });
    await tx
      .update(jobSends)
      .set({ data: JSON.stringify(send) })
      .where(eq(jobSends.id, send.id));
    await appendVersion(tx, {
      entity: "job_receipt",
      recordId: receipt.id,
      kind: "create",
      before: null,
      data: receipt,
      userId,
    });
    await appendVersion(tx, {
      entity: "job_send",
      recordId: send.id,
      kind: "edit",
      before: beforeSend,
      data: send,
      userId,
    });
    return send;
  });
}

/** Receipt amendments may change the remaining balance, never stock already moved onward. */
export async function guardRawAllocation(
  tx: Transaction,
  batchId: string,
  input: { netKg: number; ownerId: string; denier: string | null },
) {
  const [batch] = await tx
    .select()
    .from(batches)
    .where(eq(batches.id, batchId))
    .for("update");
  if (
    !batch ||
    (batch.allocatedKg > 0 &&
      (Math.round(input.netKg * 1000) < Math.round(batch.allocatedKg * 1000) ||
        input.ownerId !== batch.ownerId ||
        input.denier !== batch.denier))
  )
    throw new JobWorkError("stock_already_moved");
}
