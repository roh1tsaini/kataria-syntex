import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { replacesKnownRawMeasurements } from "@kataria-syntex/shared/raw-material";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import {
  RAW_STOCK_CHECK_OPERATION_SCOPE,
  RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
} from "@kataria-syntex/shared/raw-stock-operation-core";
import { rawStockActionResultSchema } from "@kataria-syntex/shared/raw-stock-operation";
import {
  rawStockEvidenceRecordSchema,
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
} from "@kataria-syntex/shared/raw-stock";
import type { RawStockEvidencePage } from "@kataria-syntex/shared/raw-stock-operation";
import type {
  RawStockPhysicalCheckInput,
  RawStockSummary,
  RawStockWeightCorrectionInput,
} from "@kataria-syntex/shared/raw-stock";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { batches, rawEntries, rawStockEvidence, users } from "../db/schema";
import type { Database, Db } from "../lib/db";
import { toIso } from "../lib/datetime";
import { appendVersion } from "../lib/history";
import { executeStockOperation } from "../lib/stock-operation";
import { generateId } from "../lib/token";
import { lockRawSnapshot, type JoinedRawEntry } from "./raw-material-data";
import {
  appendRawStockEvidence,
  loadLatestRawStockChecks,
  loadLockedRawStockCheck,
  resolveBatchRawStockSummary,
} from "./raw-stock";
import { RawStockError } from "./raw-stock-error";

export function nextRawStockRevision(current: number): number {
  if (
    !Number.isSafeInteger(current) ||
    current < 1 ||
    current >= Number.MAX_SAFE_INTEGER
  )
    throw new RawStockError("stock_revision_conflict");
  return current + 1;
}

/** One batched resolver for register badges; detailed evidence loads on demand. */
export async function summarizeRawEntries(
  db: Db,
  rows: readonly JoinedRawEntry[],
) {
  const checks = await loadLatestRawStockChecks(
    db,
    rows.map((row) => row.batchId),
  );
  const stock: Record<string, RawStockSummary> = {};
  for (const row of rows)
    stock[row.id] = resolveBatchRawStockSummary(
      { ...row, kg: row.netKg },
      checks.get(row.batchId) ?? null,
    );
  return stock;
}

export async function readRawStockEvidencePage(
  db: Database,
  entryId: string,
  beforeRevision?: number,
  companyId?: string,
): Promise<RawStockEvidencePage> {
  const [source] = await db
    .select({
      batch: batches,
      grossKg: rawEntries.grossKg,
      tareKg: rawEntries.tareKg,
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .where(
      and(
        eq(rawEntries.id, entryId),
        isNull(rawEntries.deletedAt),
        isNull(batches.deletedAt),
        companyId !== undefined ? eq(batches.companyId, companyId) : undefined,
      ),
    )
    .limit(1);
  if (!source) throw new RawStockError("not_found", 404);
  // The checks and the evidence page are independent reads.
  const [checks, rows] = await Promise.all([
    loadLatestRawStockChecks(db, [source.batch.id]),
    db
      .select({ record: rawStockEvidence, byName: users.name })
      .from(rawStockEvidence)
      .leftJoin(users, eq(users.id, rawStockEvidence.userId))
      .where(
        and(
          eq(rawStockEvidence.batchId, source.batch.id),
          beforeRevision === undefined
            ? undefined
            : lt(rawStockEvidence.stockRevision, beforeRevision),
        ),
      )
      .orderBy(desc(rawStockEvidence.stockRevision))
      .limit(51),
  ]);
  const records = rows.slice(0, 50).map(({ record, byName }) => {
    const evidence: unknown = JSON.parse(record.evidence);
    return {
      record: rawStockEvidenceRecordSchema.parse({ ...record, evidence }),
      byName,
    };
  });
  return {
    stock: resolveBatchRawStockSummary(
      source.batch,
      checks.get(source.batch.id) ?? null,
    ),
    measurements: {
      netKg: source.batch.kg,
      grossKg: source.grossKg,
      tareKg: source.tareKg,
    },
    records,
    nextRevision:
      rows.length > 50 ? (records.at(-1)?.record.stockRevision ?? null) : null,
  };
}

/**
 * Optional company scope on by-id stock routes: when the caller names a
 * company, the receipt must belong to it. The pre-transaction read also covers
 * an operation replay; the locked recheck inside the write is authoritative.
 */
async function assertEntryCompany(
  db: Database,
  entryId: string,
  companyId?: string,
) {
  if (companyId === undefined) return;
  const [row] = await db
    .select({ companyId: batches.companyId })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .where(
      and(
        eq(rawEntries.id, entryId),
        isNull(rawEntries.deletedAt),
        isNull(batches.deletedAt),
      ),
    )
    .limit(1);
  if (!row || row.companyId !== companyId)
    throw new RawStockError("not_found", 404);
}

export async function checkRawStock(
  db: Database,
  auth: AuthContext,
  entryId: string,
  input: RawStockPhysicalCheckInput,
  operation: StockOperationReference,
  companyId?: string,
) {
  const body = rawStockPhysicalCheckInputSchema.parse(input);
  await assertEntryCompany(db, entryId, companyId);
  return businessTransaction(db, auth, "receipts.manage", (tx) =>
    executeStockOperation(
      tx,
      {
        userId: auth.userId,
        ...operation,
        scope: RAW_STOCK_CHECK_OPERATION_SCOPE,
        payload: { entryId, ...body },
      },
      rawStockActionResultSchema,
      async () => {
        const current = await lockRawSnapshot(tx, entryId);
        if (companyId !== undefined && current.companyId !== companyId)
          throw new RawStockError("not_found", 404);
        if (current.stock.stockRevision !== body.expectedRevision)
          throw new RawStockError("stock_revision_conflict");
        const stockRevision = nextRawStockRevision(current.stock.stockRevision);
        const at = toIso(new Date());
        const record = await appendRawStockEvidence(tx, {
          id: generateId(),
          batchId: current.batchId,
          kind: "physical_check",
          stockRevision,
          userId: auth.userId,
          at,
          evidence: {
            kind: "physical_check",
            remainingKg: body.remainingKg,
            allocatedKgAtCheck: current.stock.allocatedKg,
          },
        });
        const stock = {
          ...current.stock,
          stockRevision,
          quantityReviewRequired: 0,
          allMaterialMoved:
            body.remainingKg > 0 ? 0 : current.stock.allMaterialMoved,
        };
        await tx
          .update(batches)
          .set({
            stockRevision,
            quantityReviewRequired: 0,
            allMaterialMoved: stock.allMaterialMoved,
            updatedAt: at,
          })
          .where(eq(batches.id, current.batchId));
        return {
          entryId,
          record,
          stock: resolveBatchRawStockSummary(stock, {
            id: record.id,
            remainingKg: body.remainingKg,
            allocatedKgAtCheck: current.stock.allocatedKg,
            stockRevision,
            userId: auth.userId,
            at,
          }),
        };
      },
    ),
  );
}

export async function correctRawReceiptWeight(
  db: Database,
  auth: AuthContext,
  entryId: string,
  input: RawStockWeightCorrectionInput,
  operation: StockOperationReference,
  companyId?: string,
) {
  const body = rawStockWeightCorrectionInputSchema.parse(input);
  await assertEntryCompany(db, entryId, companyId);
  return businessTransaction(db, auth, "receipts.manage", (tx) =>
    executeStockOperation(
      tx,
      {
        userId: auth.userId,
        ...operation,
        scope: RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
        payload: { entryId, ...body },
      },
      rawStockActionResultSchema,
      async () => {
        const current = await lockRawSnapshot(tx, entryId);
        if (companyId !== undefined && current.companyId !== companyId)
          throw new RawStockError("not_found", 404);
        if (current.stock.stockRevision !== body.expectedRevision)
          throw new RawStockError("stock_revision_conflict");
        const before = {
          netKg: current.snapshot.netKg,
          grossKg: current.snapshot.grossKg,
          tareKg: current.snapshot.tareKg,
        };
        const after = {
          netKg: body.netKg,
          grossKg: body.grossKg,
          tareKg: body.tareKg,
        };
        if (
          Object.keys(before).every((key) => {
            const field = key as keyof typeof before;
            return before[field] === after[field];
          })
        )
          throw new RawStockError("invalid_request", 400);
        const latestCheck = await loadLockedRawStockCheck(tx, current.batchId);
        const existing = resolveBatchRawStockSummary(
          current.stock,
          latestCheck,
        );
        const validCheck = latestCheck !== null && !existing.requiresCheck;
        const erasedUsedWeight =
          current.stock.allocatedKg > 0 &&
          before.netKg !== null &&
          after.netKg === null;
        const quantityReviewRequired = validCheck
          ? 0
          : after.netKg !== null
            ? 0
            : Number(
                erasedUsedWeight || current.stock.quantityReviewRequired !== 0,
              );
        const stockRevision = nextRawStockRevision(current.stock.stockRevision);
        const at = toIso(new Date());
        const record = await appendRawStockEvidence(tx, {
          id: generateId(),
          batchId: current.batchId,
          kind: "weight_correction",
          stockRevision,
          userId: auth.userId,
          at,
          evidence: {
            kind: "weight_correction",
            before,
            after,
            reason: body.reason,
          },
        });
        await tx
          .update(rawEntries)
          .set({ grossKg: after.grossKg, tareKg: after.tareKg, updatedAt: at })
          .where(eq(rawEntries.id, entryId));
        await tx
          .update(batches)
          .set({
            kg: after.netKg,
            weightSupplied: Number(after.netKg !== null),
            stockRevision,
            quantityReviewRequired,
            updatedAt: at,
          })
          .where(eq(batches.id, current.batchId));
        await appendVersion(tx, {
          entity: "raw_entry",
          recordId: entryId,
          kind: "edit",
          before: current.snapshot,
          data: { ...current.snapshot, ...after },
          userId: auth.userId,
        });
        return {
          entryId,
          record,
          stock: resolveBatchRawStockSummary(
            {
              ...current.stock,
              kg: after.netKg,
              stockRevision,
              quantityReviewRequired,
            },
            latestCheck,
          ),
        };
      },
    ),
  );
}

/** Generic edit/restore cannot replace used measurements without retained reasons. */
export async function guardOrdinaryRawEdit(
  tx: Parameters<typeof lockRawSnapshot>[0],
  current: Awaited<ReturnType<typeof lockRawSnapshot>>,
  next: Parameters<typeof replacesKnownRawMeasurements>[1] & {
    ownerId: string;
    denier: string | null;
  },
) {
  const check = await loadLockedRawStockCheck(tx, current.batchId);
  const used =
    current.stock.allocatedKg > 0 ||
    check !== null ||
    current.stock.allMaterialMoved !== 0;
  if (
    used &&
    (next.ownerId !== current.snapshot.ownerId ||
      next.denier !== current.snapshot.denier)
  )
    throw new RawStockError("stock_already_moved");
  if (used && replacesKnownRawMeasurements(current.snapshot, next))
    throw new RawStockError("weight_correction_required");
}
