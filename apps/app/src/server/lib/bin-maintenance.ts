import { and, eq, isNotNull, lte, notExists } from "drizzle-orm";
import { batches, rawEntries, jobSends, rawStockEvidence } from "../db/schema";
import type { Database } from "./db";
import { historyCutoff } from "./history";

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
  if (!expired.length) return removed;
  // One transaction for the whole batch: each candidate is still re-locked and
  // re-checked on its own, but the run opens one connection instead of one per row.
  return db.transaction(async (tx) => {
    for (const item of expired) {
      const [row] = await tx
        .select({ batchId: rawEntries.batchId })
        .from(rawEntries)
        .where(
          and(eq(rawEntries.id, item.id), lte(rawEntries.deletedAt, cutoff)),
        )
        .limit(1)
        .for("update");
      if (!row) continue;
      const [evidence] = await tx
        .select({ id: rawStockEvidence.id })
        .from(rawStockEvidence)
        .where(eq(rawStockEvidence.batchId, row.batchId))
        .limit(1)
        .for("update");
      if (evidence) continue;
      const sends = await tx
        .select({ id: jobSends.id })
        .from(jobSends)
        .where(eq(jobSends.sourceBatchId, row.batchId))
        .limit(1)
        .for("update");
      if (sends.length > 0) continue;
      await tx
        .delete(rawEntries)
        .where(
          and(eq(rawEntries.id, item.id), lte(rawEntries.deletedAt, cutoff)),
        );
      await tx.delete(batches).where(eq(batches.id, row.batchId));
      removed++;
    }
    return removed;
  });
}
