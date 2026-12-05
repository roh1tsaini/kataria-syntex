import { and, eq, isNotNull, lte, notExists } from "drizzle-orm";
import { batches, rawEntries, jobSends, rawStockEvidence } from "../db/schema";
import type { Database } from "./db";
import { historyCutoff } from "./history";

/**
 * One candidate under its own transaction: the source row and its physical
 * evidence are re-locked and the delete rechecks expiry, so two cron runs cannot
 * purge the same pair or drop a receipt a check or send arrived for meanwhile.
 * A scheduled run handles at most three rows every five minutes, so committing
 * per row costs little and keeps a database error on one row from discarding a
 * purge another row already committed.
 */
async function purgeExpiredRow(
  db: Database,
  id: string,
  cutoff: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ batchId: rawEntries.batchId })
      .from(rawEntries)
      .where(and(eq(rawEntries.id, id), lte(rawEntries.deletedAt, cutoff)))
      .limit(1)
      .for("update");
    if (!row) return false;
    const [evidence] = await tx
      .select({ id: rawStockEvidence.id })
      .from(rawStockEvidence)
      .where(eq(rawStockEvidence.batchId, row.batchId))
      .limit(1)
      .for("update");
    if (evidence) return false;
    const sends = await tx
      .select({ id: jobSends.id })
      .from(jobSends)
      .where(eq(jobSends.sourceBatchId, row.batchId))
      .limit(1)
      .for("update");
    if (sends.length > 0) return false;
    await tx
      .delete(rawEntries)
      .where(and(eq(rawEntries.id, id), lte(rawEntries.deletedAt, cutoff)));
    await tx.delete(batches).where(eq(batches.id, row.batchId));
    return true;
  });
}

/** Scheduled, finite work only. Audit expiry is handled by history maintenance. */
export async function purgeExpiredBin(
  db: Database,
  requested = 3,
  now = new Date(),
): Promise<number> {
  const cutoff = historyCutoff(now);
  const limit = Math.max(1, Math.min(3, Math.trunc(requested) || 3));
  const expired = await db
    .select({ id: rawEntries.id })
    .from(rawEntries)
    .where(
      and(
        isNotNull(rawEntries.deletedAt),
        lte(rawEntries.deletedAt, cutoff),
        notExists(
          db
            .select({ id: rawStockEvidence.id })
            .from(rawStockEvidence)
            .where(eq(rawStockEvidence.batchId, rawEntries.batchId)),
        ),
        notExists(
          db
            .select({ id: jobSends.id })
            .from(jobSends)
            .where(eq(jobSends.sourceBatchId, rawEntries.batchId)),
        ),
      ),
    )
    .orderBy(rawEntries.deletedAt, rawEntries.id)
    .limit(limit);
  let removed = 0;
  for (const item of expired) {
    try {
      if (await purgeExpiredRow(db, item.id, cutoff)) removed++;
    } catch {
      // Name the problem without its row: the next scheduled run retries it, and
      // the rows already committed stay purged.
      console.error("bin_purge_row_failed");
    }
  }
  return removed;
}
