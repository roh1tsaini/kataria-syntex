/**
 * Raw receipt writes: create, edit, delete and restore, each inside the
 * caller's locked business transaction. The route parses and shapes JSON; the
 * stock, history and mirrored-response writes live here.
 */
import type { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import {
  RAW_CREATE_OPERATION_SCOPE,
  rawEntryCreateSchema,
  rawEntryInputSchema,
  rawEntrySaveResultSchema,
} from "@kataria-syntex/shared/raw-material";
import type { RawEntry, RawSnapshot } from "@kataria-syntex/shared/business";
import {
  batches,
  companies,
  jobSends,
  operationBatchAllocations,
  parties,
  rawEntries,
} from "../db/schema";
import type { AuthContext } from "../auth/session";
import { businessTransaction } from "../auth/permissions";
import type { Database, Transaction } from "../lib/db";
import { toIso } from "../lib/datetime";
import { appendVersion, HistoryError, retainedVersion } from "../lib/history";
import { generateId } from "../lib/token";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { executeStockOperation } from "../lib/stock-operation";
import {
  joined,
  lockRawSnapshot,
  readEntry,
  resolveOwner,
} from "./raw-material-data";
import {
  guardOrdinaryRawEdit,
  nextRawStockRevision,
} from "./raw-stock-actions";
import { RawStockError } from "./raw-stock-error";

/** A master reference that disappeared between load and save: same 400 shape
 *  the route used to return before opening the transaction. */
export class RawSaveFieldError extends Error {
  constructor(public readonly field: "companyId" | "supplierId" | "ownerId") {
    super("invalid_raw_field");
    this.name = "RawSaveFieldError";
  }
}

export type RawSaveWeights = {
  netKg: number | null;
  grossKg: number | null;
  tareKg: number | null;
  eachBagKg: number | null;
};

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function roundNullable3(value: number | null): number | null {
  return value === null ? null : round3(value);
}

/** Stored weights keep gram precision, whatever the submitted decimals were. */
export function rawSaveWeights(
  input: Pick<
    z.infer<typeof rawEntryInputSchema>,
    "netKg" | "grossKg" | "tareKg" | "eachBagKg"
  >,
): RawSaveWeights {
  return {
    netKg: roundNullable3(input.netKg),
    grossKg: roundNullable3(input.grossKg),
    tareKg: roundNullable3(input.tareKg),
    eachBagKg: roundNullable3(input.eachBagKg),
  };
}

/** Validates master references and writes stock, history and the mirrored
 *  response inside the caller's locked business transaction. */
async function saveRawEntry(
  tx: Transaction,
  input: z.infer<typeof rawEntryCreateSchema>,
  userId: string,
): Promise<{ entry: RawEntry }> {
  const companyRows = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, input.companyId), isNull(companies.deletedAt)));
  if (!companyRows[0]) throw new RawSaveFieldError("companyId");

  const supplierRows = input.supplierId
    ? await tx
        .select({ id: parties.id, name: parties.name })
        .from(parties)
        .where(and(eq(parties.id, input.supplierId), isNull(parties.deletedAt)))
    : [];
  const supplier = supplierRows[0];
  if (input.supplierId !== null && !supplier)
    throw new RawSaveFieldError("supplierId");

  const owner = await resolveOwner(tx, input.ownerId);
  if (!owner) throw new RawSaveFieldError("ownerId");

  const entryId = generateId();
  const batchId = generateId();
  const now = toIso(new Date());
  const snapshot: RawSnapshot = {
    entryKind: input.entryKind,
    date: input.date,
    supplierId: input.supplierId,
    ownerId: input.ownerId,
    lotNo: input.lotNo,
    netKg: input.netKg,
    grossKg: input.grossKg,
    tareKg: input.tareKg,
    bags: input.bags,
    eachBagKg: input.eachBagKg,
    cones: input.cones,
    boxes: input.boxes,
    notes: input.notes,
    denier: input.denier,
    doNo: input.doNo,
    challanNo: input.challanNo,
    invoiceNo: input.invoiceNo,
    creditNoteWithStock: input.creditNoteWithStock,
  };

  await tx.insert(batches).values({
    id: batchId,
    lotNo: input.lotNo,
    companyId: input.companyId,
    ownerId: input.ownerId,
    ownerType: owner.type,
    holderId: input.companyId,
    holderType: "factory",
    stage: "raw",
    denier: input.denier,
    kg: input.netKg,
    weightSupplied: Number(input.netKg !== null),
    createdAt: now,
    updatedAt: now,
  });
  await tx.insert(rawEntries).values({
    id: entryId,
    batchId,
    entryKind: input.entryKind,
    date: input.date,
    supplierId: input.supplierId,
    grossKg: input.grossKg,
    tareKg: input.tareKg,
    bags: input.bags,
    eachBagKg: input.eachBagKg,
    cones: input.cones,
    boxes: input.boxes,
    notes: input.notes,
    doNo: input.doNo,
    supplierChallanNo: input.challanNo,
    invoiceNo: input.invoiceNo,
    creditNoteWithStock: Number(input.creditNoteWithStock),
    createdAt: now,
    updatedAt: now,
  });
  await appendVersion(tx, {
    entity: "raw_entry",
    recordId: entryId,
    kind: "create",
    before: null,
    data: snapshot,
    userId,
  });

  return {
    entry: {
      id: entryId,
      entryKind: input.entryKind,
      date: input.date,
      supplierId: input.supplierId,
      supplierName: supplier?.name ?? null,
      ownerId: input.ownerId,
      ownerType: owner.type,
      ownerName: owner.name,
      lotNo: input.lotNo,
      netKg: input.netKg,
      grossKg: input.grossKg,
      tareKg: input.tareKg,
      bags: input.bags,
      eachBagKg: input.eachBagKg,
      cones: input.cones,
      boxes: input.boxes,
      notes: input.notes,
      denier: input.denier,
      doNo: input.doNo,
      challanNo: input.challanNo,
      invoiceNo: input.invoiceNo,
      creditNoteWithStock: input.creditNoteWithStock,
      createdAt: now,
    },
  };
}

/**
 * One receipt create. An operation reference replays the stored result instead
 * of writing a second receipt.
 */
export async function createRawEntry(
  db: Database,
  auth: AuthContext,
  input: z.infer<typeof rawEntryCreateSchema>,
  operation: StockOperationReference | null,
): Promise<{ entry: RawEntry }> {
  return businessTransaction(db, auth, "receipts.manage", async (tx) =>
    operation
      ? executeStockOperation(
          tx,
          {
            userId: auth.userId,
            id: operation.id,
            createdAt: operation.createdAt,
            scope: RAW_CREATE_OPERATION_SCOPE,
            payload: input,
          },
          rawEntrySaveResultSchema,
          () => saveRawEntry(tx, input, auth.userId),
        )
      : saveRawEntry(tx, input, auth.userId),
  );
}

export type RawSaveResult =
  | { status: "saved"; entry: RawEntry }
  /** The row vanished between the write and the read back: a server fault. */
  | { status: "unreadable" };

/** Restoring never reports a stale master reference or a missing record: both
 *  throw `HistoryError("not_found", 404)` inside the transaction. */
export type RawRestoreResult =
  { status: "saved"; entry: RawEntry } | { status: "unreadable" };

/**
 * Rewrites receipt fields, its batch and a new history version. The receipt is
 * locked first, then supplier and owner liveness is revalidated inside the same
 * transaction, so a master binned after the form loaded fails the save instead
 * of slipping through a stale pre-transaction read. Master rows are read
 * without a row lock: a master binned after that revalidation and before the
 * commit is not blocked by it.
 */
export async function editRawEntry(
  db: Database,
  auth: AuthContext,
  id: string,
  body: z.infer<typeof rawEntryInputSchema>,
  companyId?: string,
): Promise<RawSaveResult> {
  const { netKg, grossKg, tareKg, eachBagKg } = rawSaveWeights(body);
  const now = toIso(new Date());
  const snapshot: RawSnapshot = {
    entryKind: body.entryKind,
    date: body.date,
    supplierId: body.supplierId,
    ownerId: body.ownerId,
    lotNo: body.lotNo,
    netKg,
    grossKg,
    tareKg,
    bags: body.bags,
    eachBagKg,
    cones: body.cones,
    boxes: body.boxes,
    notes: body.notes,
    denier: body.denier,
    doNo: body.doNo,
    challanNo: body.challanNo,
    invoiceNo: body.invoiceNo,
    creditNoteWithStock: body.creditNoteWithStock,
  };

  await businessTransaction(db, auth, "receipts.manage", async (tx) => {
    const previous = await lockRawSnapshot(tx, id);
    if (companyId !== undefined && previous.companyId !== companyId)
      throw new HistoryError("not_found", 404);
    if (body.supplierId !== null) {
      const [supplier] = await tx
        .select({ id: parties.id })
        .from(parties)
        .where(and(eq(parties.id, body.supplierId), isNull(parties.deletedAt)))
        .limit(1);
      if (!supplier) throw new RawSaveFieldError("supplierId");
    }
    const owner = await resolveOwner(tx, body.ownerId);
    if (!owner) throw new RawSaveFieldError("ownerId");
    await guardOrdinaryRawEdit(tx, previous, snapshot);
    await tx
      .update(rawEntries)
      .set({
        entryKind: body.entryKind,
        date: body.date,
        supplierId: body.supplierId,
        grossKg,
        tareKg,
        bags: body.bags,
        eachBagKg,
        cones: body.cones,
        boxes: body.boxes,
        notes: body.notes,
        doNo: body.doNo,
        supplierChallanNo: body.challanNo,
        invoiceNo: body.invoiceNo,
        creditNoteWithStock: Number(body.creditNoteWithStock),
        updatedAt: now,
      })
      .where(eq(rawEntries.id, id));
    await tx
      .update(batches)
      .set({
        lotNo: body.lotNo,
        ownerId: body.ownerId,
        ownerType: owner.type,
        denier: body.denier,
        kg: netKg,
        weightSupplied: Number(netKg !== null),
        stockRevision: nextRawStockRevision(previous.stock.stockRevision),
        updatedAt: now,
      })
      .where(eq(batches.id, previous.batchId));
    await appendVersion(tx, {
      entity: "raw_entry",
      recordId: id,
      kind: "edit",
      before: previous.snapshot,
      data: snapshot,
      userId: auth.userId,
    });
  });
  const entry = await readEntry(db, id);
  return entry ? { status: "saved", entry } : { status: "unreadable" };
}

/**
 * Bins a receipt and its batch. A receipt any movement already touched stays
 * in the register: its stock cannot leave silently.
 */
export async function deleteRawEntry(
  db: Database,
  auth: AuthContext,
  id: string,
  companyId?: string,
): Promise<{ status: "deleted" } | { status: "not_found" }> {
  const rows = await db
    .select(joined)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const row = rows[0];
  if (!row) return { status: "not_found" };

  const now = toIso(new Date());
  await businessTransaction(db, auth, "receipts.manage", async (tx) => {
    const previous = await lockRawSnapshot(tx, id);
    if (companyId !== undefined && previous.companyId !== companyId)
      throw new HistoryError("not_found", 404);
    const [movement] = await tx
      .select({ id: operationBatchAllocations.recordId })
      .from(operationBatchAllocations)
      .where(eq(operationBatchAllocations.batchId, previous.batchId))
      .limit(1);
    // Job-work sends raise the source's allocated weight without writing an
    // allocation row, so the send itself must also keep the receipt here.
    const sent =
      previous.stock.allocatedKg > 0
        ? true
        : (
            await tx
              .select({ id: jobSends.id })
              .from(jobSends)
              .where(eq(jobSends.sourceBatchId, previous.batchId))
              .limit(1)
          ).length > 0;
    if (movement || sent) throw new RawStockError("stock_already_moved");
    await tx
      .update(rawEntries)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(rawEntries.id, id));
    await tx
      .update(batches)
      .set({
        deletedAt: now,
        updatedAt: now,
        stockRevision: nextRawStockRevision(previous.stock.stockRevision),
      })
      .where(eq(batches.id, row.batchId));
    await appendVersion(tx, {
      entity: "raw_entry",
      recordId: id,
      kind: "delete",
      data: previous.snapshot,
      before: previous.snapshot,
      userId: auth.userId,
    });
  });
  return { status: "deleted" };
}

/** Re-applying a retained version is itself a new change with its own version. */
export async function restoreRawEntryVersion(
  db: Database,
  auth: AuthContext,
  id: string,
  version: number,
  companyId?: string,
): Promise<RawRestoreResult> {
  await businessTransaction(
    db,
    auth,
    ["receipts.manage", "history.restore"],
    async (tx) => {
      const current = await lockRawSnapshot(tx, id);
      if (companyId !== undefined && current.companyId !== companyId)
        throw new HistoryError("not_found", 404);
      const stored = await retainedVersion(tx, "raw_entry", id, version);
      if (!stored) throw new HistoryError("not_found", 404);
      const parsed = rawEntryInputSchema.safeParse(
        JSON.parse(stored.data) as unknown,
      );
      if (!parsed.success) throw new HistoryError("not_found", 404);
      const snapshot = parsed.data;
      const [supplier] = snapshot.supplierId
        ? await tx
            .select({ id: parties.id })
            .from(parties)
            .where(
              and(
                eq(parties.id, snapshot.supplierId),
                isNull(parties.deletedAt),
              ),
            )
            .limit(1)
        : [undefined];
      const owner = await resolveOwner(tx, snapshot.ownerId);
      if ((snapshot.supplierId !== null && !supplier) || !owner)
        throw new HistoryError("not_found", 404);
      const { netKg, grossKg, tareKg, eachBagKg } = rawSaveWeights(snapshot);
      const data: RawSnapshot = {
        ...snapshot,
        netKg,
        grossKg,
        tareKg,
        eachBagKg,
      };
      const now = toIso(new Date());
      await guardOrdinaryRawEdit(tx, current, data);
      await tx
        .update(rawEntries)
        .set({
          entryKind: data.entryKind,
          date: data.date,
          supplierId: data.supplierId,
          grossKg,
          tareKg,
          bags: data.bags,
          eachBagKg,
          cones: data.cones,
          boxes: data.boxes,
          notes: data.notes,
          doNo: data.doNo,
          supplierChallanNo: data.challanNo,
          invoiceNo: data.invoiceNo,
          creditNoteWithStock: Number(data.creditNoteWithStock),
          updatedAt: now,
        })
        .where(eq(rawEntries.id, id));
      await tx
        .update(batches)
        .set({
          lotNo: data.lotNo,
          ownerId: data.ownerId,
          ownerType: owner.type,
          denier: data.denier,
          kg: netKg,
          weightSupplied: Number(netKg !== null),
          stockRevision: nextRawStockRevision(current.stock.stockRevision),
          updatedAt: now,
        })
        .where(eq(batches.id, current.batchId));
      await appendVersion(tx, {
        entity: "raw_entry",
        recordId: id,
        kind: "restore",
        before: current.snapshot,
        data,
        userId: auth.userId,
      });
    },
  );
  const entry = await readEntry(db, id);
  return entry ? { status: "saved", entry } : { status: "unreadable" };
}
