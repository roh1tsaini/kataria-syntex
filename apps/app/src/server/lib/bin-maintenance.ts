import { and, eq, isNotNull, lte, or } from "drizzle-orm";
import { batches, movements, rawEntries, jobSends } from "../db/schema";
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
      and(isNotNull(rawEntries.deletedAt), lte(rawEntries.deletedAt, cutoff)),
    )
    .orderBy(rawEntries.deletedAt, rawEntries.id)
    .limit(limit);
  let removed = 0;
  for (const item of expired) {
    const deleted = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ batchId: rawEntries.batchId })
        .from(rawEntries)
        .where(
          and(eq(rawEntries.id, item.id), lte(rawEntries.deletedAt, cutoff)),
        )
        .limit(1)
        .for("update");
      if (!row) return false;
      const linked = await tx
        .select({ id: movements.id })
        .from(movements)
        .where(
          or(
            eq(movements.fromBatchId, row.batchId),
            eq(movements.toBatchId, row.batchId),
          ),
        )
        .limit(1);
      const sends = await tx
        .select({ id: jobSends.id })
        .from(jobSends)
        .where(eq(jobSends.sourceBatchId, row.batchId))
        .limit(1);
      await tx
        .delete(rawEntries)
        .where(
          and(eq(rawEntries.id, item.id), lte(rawEntries.deletedAt, cutoff)),
        );
      if (linked.length === 0 && sends.length === 0) {
        await tx.delete(batches).where(eq(batches.id, row.batchId));
      }
      return true;
    });
    if (deleted) removed++;
  }
  return removed;
}
