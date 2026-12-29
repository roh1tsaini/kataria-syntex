import { lte } from "drizzle-orm";
import {
  loginCodes,
  qrLogins,
  rateLimits,
  telegramDrafts,
  telegramPendingActions,
} from "../db/schema";
import { purgeInBatches, type Database } from "./db";

/** Scheduled indexed batches only; public login/poll requests never perform cleanup scans. */
export async function cleanupAuthState(db: Database, now = new Date()) {
  const at = now.toISOString();
  const oldWindow = new Date(now.getTime() - 86_400_000).toISOString();
  // Keep expired login challenges through the account request-budget window.
  const loginCutoff = new Date(now.getTime() - 15 * 60_000).toISOString();
  // The five tables are independent, so their bounded batches run together.
  const [
    deletedLoginCodes,
    deletedTelegramActions,
    deletedTelegramDrafts,
    deletedRequests,
    deletedWindows,
  ] = await Promise.all([
    purgeInBatches((size) =>
      db
        .delete(loginCodes)
        .where(lte(loginCodes.expiresAt, loginCutoff))
        .limit(size),
    ),
    purgeInBatches((size) =>
      db
        .delete(telegramPendingActions)
        .where(lte(telegramPendingActions.expiresAt, loginCutoff))
        .limit(size),
    ),
    purgeInBatches((size) =>
      db
        .delete(telegramDrafts)
        .where(lte(telegramDrafts.expiresAt, loginCutoff))
        .limit(size),
    ),
    purgeInBatches((size) =>
      db.delete(qrLogins).where(lte(qrLogins.expiresAt, at)).limit(size),
    ),
    purgeInBatches((size) =>
      db
        .delete(rateLimits)
        .where(lte(rateLimits.windowStart, oldWindow))
        .limit(size),
    ),
  ]);
  return {
    deletedLoginCodes,
    deletedTelegramActions,
    deletedTelegramDrafts,
    deletedRequests,
    deletedWindows,
  };
}
