import { and, asc, inArray, lte } from "drizzle-orm";
import {
  qrLogins,
  rateLimits,
  staffLogins,
  telegramPendingActions,
} from "../db/schema";
import { changedRows, type Db } from "./db";

/** Scheduled indexed batches only; public login/poll requests never perform cleanup scans. */
export async function cleanupAuthState(db: Db, now = new Date()) {
  const at = now.toISOString();
  const oldWindow = new Date(now.getTime() - 86_400_000).toISOString();
  // Keep expired request rows through the account request-budget window.
  const staffCutoff = new Date(now.getTime() - 15 * 60_000).toISOString();
  const staffRequests = await db
    .select({ id: staffLogins.id })
    .from(staffLogins)
    .where(lte(staffLogins.expiresAt, staffCutoff))
    .orderBy(asc(staffLogins.expiresAt), asc(staffLogins.id))
    .limit(100);
  if (staffRequests.length)
    await db.delete(staffLogins).where(
      and(
        lte(staffLogins.expiresAt, staffCutoff),
        inArray(
          staffLogins.id,
          staffRequests.map((row) => row.id),
        ),
      ),
    );
  const proposals = await db
    .select({ nonce: telegramPendingActions.nonce })
    .from(telegramPendingActions)
    .where(lte(telegramPendingActions.expiresAt, staffCutoff))
    .orderBy(
      asc(telegramPendingActions.expiresAt),
      asc(telegramPendingActions.nonce),
    )
    .limit(100);
  let deletedTelegramActions = 0;
  if (proposals.length)
    deletedTelegramActions = changedRows(
      await db.delete(telegramPendingActions).where(
        and(
          lte(telegramPendingActions.expiresAt, staffCutoff),
          inArray(
            telegramPendingActions.nonce,
            proposals.map((row) => row.nonce),
          ),
        ),
      ),
    );
  // Purpose-agnostic expiry sweep: covers every QR request kind (owner,
  // self, staff, owner_proof) and both claim methods (qr, otp), so step-up
  // proof requests and self-approval rows are collected on the same schedule.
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
  return { deletedRequests, deletedWindows, deletedTelegramActions };
}
