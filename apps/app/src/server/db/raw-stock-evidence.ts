import { and, asc, desc, eq, inArray, max, or } from "drizzle-orm";
import {
  index,
  bigint,
  longtext,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { rawStockEvidenceRecordSchema } from "@kataria-syntex/shared/raw-stock";
import type {
  RawStockCheckSnapshot,
  RawStockEvidenceRecord,
} from "@kataria-syntex/shared/raw-stock";
import type { Database, Db, Transaction } from "../lib/db";

/** Evidence revisions are unique per source and never enter history cleanup. */
export const rawStockEvidence = mysqlTable(
  "raw_stock_evidence",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    batchId: varchar("batch_id", { length: 36 }).notNull(),
    kind: varchar("kind", { length: 24 }).notNull(),
    stockRevision: bigint("stock_revision", { mode: "number" }).notNull(),
    userId: varchar("user_id", { length: 36 }).notNull(),
    at: varchar("at", { length: 24 }).notNull(),
    evidence: longtext("evidence").notNull(),
  },
  (table) => [
    uniqueIndex("uq_raw_stock_evidence_batch_revision").on(
      table.batchId,
      table.stockRevision,
    ),
    index("idx_raw_stock_evidence_batch_kind_revision").on(
      table.batchId,
      table.kind,
      table.stockRevision,
    ),
  ],
);

const MAX_BATCH_IDS_PER_QUERY = 200;

/** One stored evidence row as the driver returns it. */
type RawStockEvidenceRow = {
  id: string;
  batchId: string;
  kind: string;
  stockRevision: number;
  userId: string;
  at: string;
  evidence: string;
};

/** Validate one stored row: its JSON, its record shape and its check payload. */
export function parseRawStockEvidenceRow(
  row: RawStockEvidenceRow,
): RawStockEvidenceRecord {
  let evidenceJson: unknown;
  try {
    evidenceJson = JSON.parse(row.evidence) as unknown;
  } catch {
    throw new Error("invalid_raw_stock_evidence");
  }
  return rawStockEvidenceRecordSchema.parse({ ...row, evidence: evidenceJson });
}

/**
 * One capped chunk of the latest-check read: a grouped max + join, not one
 * history scan per batch.
 */
async function loadLatestRawStockCheckChunk(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, RawStockCheckSnapshot>> {
  const latestChecks = new Map<string, RawStockCheckSnapshot>();
  const latestByBatch = db
    .select({
      batchId: rawStockEvidence.batchId,
      stockRevision: max(rawStockEvidence.stockRevision).as("stockRevision"),
    })
    .from(rawStockEvidence)
    .where(
      and(
        inArray(rawStockEvidence.batchId, ids),
        eq(rawStockEvidence.kind, "physical_check"),
      ),
    )
    .groupBy(rawStockEvidence.batchId)
    .as("latest_raw_stock_check");

  const rows = await db
    .select({
      id: rawStockEvidence.id,
      batchId: rawStockEvidence.batchId,
      kind: rawStockEvidence.kind,
      stockRevision: rawStockEvidence.stockRevision,
      userId: rawStockEvidence.userId,
      at: rawStockEvidence.at,
      evidence: rawStockEvidence.evidence,
    })
    .from(rawStockEvidence)
    .innerJoin(
      latestByBatch,
      and(
        eq(rawStockEvidence.batchId, latestByBatch.batchId),
        eq(rawStockEvidence.stockRevision, latestByBatch.stockRevision),
      ),
    )
    .where(eq(rawStockEvidence.kind, "physical_check"))
    .orderBy(desc(rawStockEvidence.stockRevision));

  for (const row of rows) {
    const record = parseRawStockEvidenceRow(row);
    if (record.kind !== "physical_check" || !ids.includes(record.batchId))
      throw new Error("invalid_raw_stock_evidence");
    const snapshot = rawStockCheckSnapshot(record);
    latestChecks.set(record.batchId, snapshot);
  }
  return latestChecks;
}

function chunkBatchIds(batchIds: readonly string[]): string[][] {
  const uniqueIds = [...new Set(batchIds)];
  const chunks: string[][] = [];
  for (
    let start = 0;
    start < uniqueIds.length;
    start += MAX_BATCH_IDS_PER_QUERY
  )
    chunks.push(uniqueIds.slice(start, start + MAX_BATCH_IDS_PER_QUERY));
  return chunks;
}

/**
 * Read one latest-check row per source using a grouped max + join, not one
 * history scan per batch. Chunks cap each generated IN list and execute
 * sequentially so the same helper is safe to use with a TiDB transaction.
 */
export async function loadLatestRawStockChecks(
  db: Db,
  batchIds: readonly string[],
): Promise<Map<string, RawStockCheckSnapshot>> {
  const latestChecks = new Map<string, RawStockCheckSnapshot>();
  for (const ids of chunkBatchIds(batchIds)) {
    const chunk = await loadLatestRawStockCheckChunk(db, ids);
    for (const [batchId, snapshot] of chunk)
      latestChecks.set(batchId, snapshot);
  }
  return latestChecks;
}

/**
 * Top-level variant: the capped chunks are independent reads on the same
 * snapshot, so they run together. Never call this with a transaction handle,
 * where TiDB rejects overlapping statements.
 */
export async function loadLatestRawStockChecksConcurrent(
  db: Database,
  batchIds: readonly string[],
): Promise<Map<string, RawStockCheckSnapshot>> {
  const latestChecks = new Map<string, RawStockCheckSnapshot>();
  const chunks = await Promise.all(
    chunkBatchIds(batchIds).map((ids) => loadLatestRawStockCheckChunk(db, ids)),
  );
  for (const chunk of chunks)
    for (const [batchId, snapshot] of chunk)
      latestChecks.set(batchId, snapshot);
  return latestChecks;
}

/**
 * After locking a source, use a current read for its check too. An ordinary
 * snapshot read could predate the physical check that produced that revision.
 */
export async function loadLockedRawStockCheck(
  tx: Transaction,
  batchId: string,
): Promise<RawStockCheckSnapshot | null> {
  const [row] = await tx
    .select()
    .from(rawStockEvidence)
    .where(
      and(
        eq(rawStockEvidence.batchId, batchId),
        eq(rawStockEvidence.kind, "physical_check"),
      ),
    )
    .orderBy(desc(rawStockEvidence.stockRevision))
    .limit(1)
    .for("update");
  if (!row) return null;
  return rawStockCheckSnapshot(parseRawStockEvidenceRow(row));
}

/**
 * Called after locking the batches, which serializes new checks for them, so
 * the grouped max and the locking read of just those rows stay consistent.
 * Only the latest check per batch is locked and loaded, never the history.
 */
export async function loadLockedRawStockChecks(
  tx: Transaction,
  batchIds: readonly string[],
): Promise<Map<string, RawStockCheckSnapshot>> {
  const latest = new Map<string, RawStockCheckSnapshot>();
  const uniqueIds = [...new Set(batchIds)];
  for (
    let start = 0;
    start < uniqueIds.length;
    start += MAX_BATCH_IDS_PER_QUERY
  ) {
    const ids = uniqueIds.slice(start, start + MAX_BATCH_IDS_PER_QUERY);
    const maxRows = await tx
      .select({
        batchId: rawStockEvidence.batchId,
        stockRevision: max(rawStockEvidence.stockRevision).as("stockRevision"),
      })
      .from(rawStockEvidence)
      .where(
        and(
          inArray(rawStockEvidence.batchId, ids),
          eq(rawStockEvidence.kind, "physical_check"),
        ),
      )
      .groupBy(rawStockEvidence.batchId);
    const conditions = maxRows.flatMap((row) =>
      row.stockRevision === null
        ? []
        : [
            and(
              eq(rawStockEvidence.batchId, row.batchId),
              eq(rawStockEvidence.stockRevision, row.stockRevision),
            ),
          ],
    );
    if (!conditions.length) continue;
    const rows = await tx
      .select()
      .from(rawStockEvidence)
      .where(
        and(eq(rawStockEvidence.kind, "physical_check"), or(...conditions)),
      )
      .orderBy(desc(rawStockEvidence.stockRevision), asc(rawStockEvidence.id))
      .for("update");
    for (const row of rows) {
      if (!ids.includes(row.batchId))
        throw new Error("invalid_raw_stock_evidence");
      // Two rows can only share a revision if the stored evidence is already
      // inconsistent; keep the first in the fixed order so the read stays
      // deterministic.
      if (latest.has(row.batchId)) continue;
      latest.set(
        row.batchId,
        rawStockCheckSnapshot(parseRawStockEvidenceRow(row)),
      );
    }
  }
  return latest;
}

/** The check values a summary needs, once the record itself is validated. */
export function rawStockCheckSnapshot(
  record: RawStockEvidenceRecord,
): RawStockCheckSnapshot {
  if (record.evidence.kind !== "physical_check")
    throw new Error("invalid_raw_stock_evidence");
  return {
    id: record.id,
    remainingKg: record.evidence.remainingKg,
    allocatedKgAtCheck: record.evidence.allocatedKgAtCheck,
    stockRevision: record.stockRevision,
    userId: record.userId,
    at: record.at,
  };
}

/**
 * Append validated evidence inside the caller's existing transaction.
 * Source locking and stockRevision increments remain the caller's job.
 */
export async function appendRawStockEvidence(
  tx: Transaction,
  input: RawStockEvidenceRecord,
): Promise<RawStockEvidenceRecord> {
  const record = rawStockEvidenceRecordSchema.parse(input);
  await tx.insert(rawStockEvidence).values({
    id: record.id,
    batchId: record.batchId,
    kind: record.kind,
    stockRevision: record.stockRevision,
    userId: record.userId,
    at: record.at,
    evidence: JSON.stringify(record.evidence),
  });
  return record;
}
