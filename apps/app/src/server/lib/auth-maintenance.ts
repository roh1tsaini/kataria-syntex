import { and, asc, eq, inArray, lte } from "drizzle-orm";
import {
  loginCodes,
  qrLogins,
  rateLimits,
  telegramDrafts,
  telegramPendingActions,
} from "../db/schema";
import { changedRows, type Db } from "./db";

async function cleanupLoginCodes(db: Db, cutoff: string): Promise<number> {
  const rows = await db
    .select({ id: loginCodes.id })
    .from(loginCodes)
    .where(lte(loginCodes.expiresAt, cutoff))
    .orderBy(asc(loginCodes.expiresAt), asc(loginCodes.id))
    .limit(100);
  if (!rows.length) return 0;
  return changedRows(
    await db.delete(loginCodes).where(
      and(
        lte(loginCodes.expiresAt, cutoff),
        inArray(
          loginCodes.id,
          rows.map((row) => row.id),
        ),
      ),
    ),
  );
}

async function cleanupTelegramActions(db: Db, cutoff: string): Promise<number> {
  const rows = await db
    .select({ nonce: telegramPendingActions.nonce })
    .from(telegramPendingActions)
    .where(lte(telegramPendingActions.expiresAt, cutoff))
    .orderBy(
      asc(telegramPendingActions.expiresAt),
      asc(telegramPendingActions.nonce),
    )
    .limit(100);
  if (!rows.length) return 0;
  return changedRows(
    await db.delete(telegramPendingActions).where(
      and(
        lte(telegramPendingActions.expiresAt, cutoff),
        inArray(
          telegramPendingActions.nonce,
          rows.map((row) => row.nonce),
        ),
      ),
    ),
  );
}

async function cleanupTelegramDrafts(db: Db, cutoff: string): Promise<number> {
  const rows = await db
    .select({
      actorId: telegramDrafts.actorId,
      chatId: telegramDrafts.chatId,
    })
    .from(telegramDrafts)
    .where(lte(telegramDrafts.expiresAt, cutoff))
    .orderBy(
      asc(telegramDrafts.expiresAt),
      asc(telegramDrafts.actorId),
      asc(telegramDrafts.chatId),
    )
    .limit(100);
  if (!rows.length) return 0;
  let deleted = 0;
  // Composite key: batch per chatId with actorId IN (...) so each DELETE stays
  // indexed and bounded (there are only two trusted chats).
  const byChat = new Map<string, string[]>();
  for (const row of rows) {
    const actors = byChat.get(row.chatId);
    if (actors) actors.push(row.actorId);
    else byChat.set(row.chatId, [row.actorId]);
  }
  for (const [chatId, actorIds] of byChat) {
    deleted += changedRows(
      await db
        .delete(telegramDrafts)
        .where(
          and(
            lte(telegramDrafts.expiresAt, cutoff),
            eq(telegramDrafts.chatId, chatId),
            inArray(telegramDrafts.actorId, actorIds),
          ),
        ),
    );
  }
  return deleted;
}

async function cleanupQrLogins(db: Db, cutoff: string): Promise<number> {
  const rows = await db
    .select({ id: qrLogins.id })
    .from(qrLogins)
    .where(lte(qrLogins.expiresAt, cutoff))
    .orderBy(asc(qrLogins.expiresAt), asc(qrLogins.id))
    .limit(100);
  if (!rows.length) return 0;
  return changedRows(
    await db.delete(qrLogins).where(
      and(
        lte(qrLogins.expiresAt, cutoff),
        inArray(
          qrLogins.id,
          rows.map((row) => row.id),
        ),
      ),
    ),
  );
}

async function cleanupRateLimits(db: Db, cutoff: string): Promise<number> {
  const rows = await db
    .select({ key: rateLimits.key })
    .from(rateLimits)
    .where(lte(rateLimits.windowStart, cutoff))
    .orderBy(asc(rateLimits.windowStart), asc(rateLimits.key))
    .limit(100);
  if (!rows.length) return 0;
  return changedRows(
    await db.delete(rateLimits).where(
      and(
        lte(rateLimits.windowStart, cutoff),
        inArray(
          rateLimits.key,
          rows.map((row) => row.key),
        ),
      ),
    ),
  );
}

/** Scheduled indexed batches only; public login/poll requests never perform cleanup scans. */
export async function cleanupAuthState(db: Db, now = new Date()) {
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
    cleanupLoginCodes(db, loginCutoff),
    cleanupTelegramActions(db, loginCutoff),
    cleanupTelegramDrafts(db, loginCutoff),
    cleanupQrLogins(db, at),
    cleanupRateLimits(db, oldWindow),
  ]);
  return {
    deletedLoginCodes,
    deletedTelegramActions,
    deletedTelegramDrafts,
    deletedRequests,
    deletedWindows,
  };
}
