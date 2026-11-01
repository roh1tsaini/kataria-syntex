import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { qrLogins, rateLimits } from "../db/schema";
import { changedRows, type Db } from "./db";

/** Scheduled indexed batches only; public login/poll requests never perform cleanup scans. */
export async function cleanupAuthState(db: Db, now = new Date()) {
  const at = now.toISOString();
  const oldWindow = new Date(now.getTime() - 86_400_000).toISOString();
  const requests = await db
    .select({ id: qrLogins.id })
    .from(qrLogins)
    .where(lte(qrLogins.expiresAt, at))
    .orderBy(asc(qrLogins.expiresAt), asc(qrLogins.id))
    .limit(100);
  let deletedRequests = 0;
  if (requests.length)
    deletedRequests = changedRows(
      await db.delete(qrLogins).where(
        and(
          lte(qrLogins.expiresAt, at),
          inArray(
            qrLogins.id,
            requests.map((row) => row.id),
          ),
        ),
      ),
    );
  const windows = await db
    .select({ key: rateLimits.key })
    .from(rateLimits)
    .where(lte(rateLimits.windowStart, oldWindow))
    .orderBy(asc(rateLimits.windowStart), asc(rateLimits.key))
    .limit(100);
  let deletedWindows = 0;
  if (windows.length)
    deletedWindows = changedRows(
      await db.delete(rateLimits).where(
        and(
          lte(rateLimits.windowStart, oldWindow),
          inArray(
            rateLimits.key,
            windows.map((row) => row.key),
          ),
        ),
      ),
    );
  return { deletedRequests, deletedWindows };
}
