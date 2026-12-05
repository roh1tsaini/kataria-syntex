import { and, desc, eq, inArray, max } from "drizzle-orm";
import {
  index,
  bigint,
  longtext,
  mysqlTable,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { rawStockEvidenceRecordSchema } from "@kataria-syntex/shared";
import type {
  RawStockCheckSnapshot,
  RawStockEvidenceRecord,
} from "@kataria-syntex/shared";
import type { Db, Transaction } from "../lib/db";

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

/**
 * Read one latest-check row per source using a grouped max + join, not one
 * history scan per batch. Chunks cap each generated IN list and execute
 * sequentially so the same helper is safe to use with a TiDB transaction.
 */
export async function loadLatestRawStockChecks(
  db: Db,
  batchIds: readonly string[],
): Promise<Map<string, RawStockCheckSnapshot>> {
  const uniqueIds = [...new Set(batchIds)];
  const latestChecks = new Map<string, RawStockCheckSnapshot>();

  for (
    let start = 0;
    start < uniqueIds.length;
    start += MAX_BATCH_IDS_PER_QUERY
  ) {
    const ids = uniqueIds.slice(start, start + MAX_BATCH_IDS_PER_QUERY);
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
      let evidenceJson: unknown;
      try {
        evidenceJson = JSON.parse(row.evidence) as unknown;
      } catch {
        throw new Error("invalid_raw_stock_evidence");
      }
      const parsed = rawStockEvidenceRecordSchema.parse({
        id: row.id,
        batchId: row.batchId,
        kind: row.kind,
        stockRevision: row.stockRevision,
        userId: row.userId,
        at: row.at,
        evidence: evidenceJson,
      });
      if (parsed.kind !== "physical_check" || !ids.includes(parsed.batchId))
        throw new Error("invalid_raw_stock_evidence");
      const snapshot = checkSnapshot(parsed);
      latestChecks.set(parsed.batchId, snapshot);
    }
  }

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
  const evidence: unknown = JSON.parse(row.evidence);
  return checkSnapshot(
    rawStockEvidenceRecordSchema.parse({ ...row, evidence }),
  );
}

/** Called after locking the batches. A snapshot could miss a newly committed check. */
export async function loadLockedRawStockChecks(
  tx: Transaction,
  batchIds: readonly string[],
): Promise<Map<string, RawStockCheckSnapshot>> {
  const latest = new Map<string, RawStockCheckSnapshot>();
  if (!batchIds.length) return latest;
  const rows = await tx
    .select()
    .from(rawStockEvidence)
    .where(
      and(
        inArray(rawStockEvidence.batchId, batchIds),
        eq(rawStockEvidence.kind, "physical_check"),
      ),
    )
    .orderBy(desc(rawStockEvidence.stockRevision))
    .for("update");
  for (const row of rows) {
    if (latest.has(row.batchId)) continue;
    const evidence: unknown = JSON.parse(row.evidence);
    latest.set(
      row.batchId,
      checkSnapshot(rawStockEvidenceRecordSchema.parse({ ...row, evidence })),
    );
  }
  return latest;
}

function checkSnapshot(record: RawStockEvidenceRecord): RawStockCheckSnapshot {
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
