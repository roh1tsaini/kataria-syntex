import { and, eq } from "drizzle-orm";
import { ownerAuthenticators } from "../db/schema";
import { changedRows, type Transaction } from "../lib/db";
import { configuredOwnerId, lockUsers } from "./authority";
import { AuthFlowError } from "./errors";
import { AuthorizationError } from "./permissions";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  totpUri,
  verifyTotp,
} from "./totp";

const STAGING_MS = 5 * 60_000;

function checkKey(key: string | undefined): asserts key is string {
  try {
    if (!key || !/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error();
    const decoded = atob(key.replace(/-/g, "+").replace(/_/g, "/") + "=");
    if (
      decoded.length !== 32 ||
      btoa(decoded)
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "") !== key
    )
      throw new Error();
  } catch {
    throw new AuthFlowError("auth_not_ready", 503);
  }
}

async function openSecret(
  envelope: string,
  userId: string,
  key: string,
): Promise<string> {
  try {
    return await decryptTotpSecret(envelope, userId, key);
  } catch {
    throw new AuthFlowError("auth_not_ready", 503);
  }
}

async function ownerRow(tx: Transaction, userId: string, activeOnly: boolean) {
  if (!userId || userId.length > 36) return null;
  const locked = await lockUsers(tx, [userId]);
  const user = locked.users.get(userId);
  if (
    !user ||
    locked.ownerId !== userId ||
    (activeOnly
      ? user.status !== "active" || user.role !== "super_admin"
      : !["active", "pending"].includes(user.status) ||
        !["staff", "super_admin"].includes(user.role))
  )
    return null;
  const credential = (
    await tx
      .select()
      .from(ownerAuthenticators)
      .where(eq(ownerAuthenticators.userId, userId))
      .limit(1)
      .for("update")
  )[0];
  return { user, credential };
}

/** Caller must first verify a Telegram setup or recovery grant in this transaction; this function does not authorize anonymous callers. */
export async function beginOwnerEnrollment(
  tx: Transaction,
  userId: string,
  requestId: string,
  key: string | undefined,
  nowMs = Date.now(),
) {
  checkKey(key);
  const owner = await ownerRow(tx, userId, false);
  if (!owner || !requestId || requestId.length > 36)
    throw new AuthorizationError();
  const row = owner.credential;
  if (
    row?.pendingRequestId === requestId &&
    row.pendingSecret &&
    row.pendingExpiresAt &&
    Date.parse(row.pendingExpiresAt) > nowMs
  ) {
    const secret = await openSecret(row.pendingSecret, userId, key);
    return {
      secret,
      uri: totpUri(secret, "Super Admin"),
      expiresAt: row.pendingExpiresAt,
    };
  }
  const secret = generateTotpSecret();
  let pendingSecret: string;
  try {
    pendingSecret = await encryptTotpSecret(secret, userId, key);
  } catch {
    throw new AuthFlowError("auth_not_ready", 503);
  }
  const expiresAt = new Date(nowMs + STAGING_MS).toISOString();
  const updatedAt = new Date(nowMs).toISOString();
  if (row)
    await tx
      .update(ownerAuthenticators)
      .set({
        pendingSecret,
        pendingRequestId: requestId,
        pendingExpiresAt: expiresAt,
        updatedAt,
      })
      .where(eq(ownerAuthenticators.userId, userId));
  else
    await tx.insert(ownerAuthenticators).values({
      userId,
      pendingSecret,
      pendingRequestId: requestId,
      pendingExpiresAt: expiresAt,
      updatedAt,
    });
  return { secret, uri: totpUri(secret, "Super Admin"), expiresAt };
}

/** Caller must first verify a Telegram setup or recovery grant in this transaction; this function does not authorize anonymous callers. The caller activates the owner role after success in the same transaction. */
export async function confirmOwnerEnrollment(
  tx: Transaction,
  userId: string,
  requestId: string,
  code: string,
  key: string | undefined,
  nowMs = Date.now(),
): Promise<number | null> {
  checkKey(key);
  const owner = await ownerRow(tx, userId, false);
  const row = owner?.credential;
  if (
    !row ||
    !requestId ||
    row.pendingRequestId !== requestId ||
    !row.pendingSecret ||
    !row.pendingExpiresAt ||
    !(Date.parse(row.pendingExpiresAt) > nowMs)
  )
    return null;
  const secret = await openSecret(row.pendingSecret, userId, key);
  const counter = await verifyTotp(secret, code, nowMs, null);
  if (counter === null) return null;
  const result = await tx
    .update(ownerAuthenticators)
    .set({
      encryptedSecret: row.pendingSecret,
      lastCounter: counter,
      pendingSecret: null,
      pendingRequestId: null,
      pendingExpiresAt: null,
      updatedAt: new Date(nowMs).toISOString(),
    })
    .where(
      and(
        eq(ownerAuthenticators.userId, userId),
        eq(ownerAuthenticators.pendingRequestId, requestId),
        eq(ownerAuthenticators.pendingSecret, row.pendingSecret),
        eq(ownerAuthenticators.pendingExpiresAt, row.pendingExpiresAt),
      ),
    );
  return changedRows(result) === 1 ? counter : null;
}

export async function consumeOwnerTotp(
  tx: Transaction,
  userId: string,
  code: string,
  key: string | undefined,
  nowMs = Date.now(),
): Promise<number | null> {
  checkKey(key);
  const owner = await ownerRow(tx, userId, true);
  const row = owner?.credential;
  if (!row?.encryptedSecret) return null;
  const secret = await openSecret(row.encryptedSecret, userId, key);
  const counter = await verifyTotp(
    secret,
    code,
    nowMs,
    row.lastCounter === -1 ? null : row.lastCounter,
  );
  if (counter === null) return null;
  const result = await tx
    .update(ownerAuthenticators)
    .set({ lastCounter: counter, updatedAt: new Date(nowMs).toISOString() })
    .where(
      and(
        eq(ownerAuthenticators.userId, userId),
        eq(ownerAuthenticators.encryptedSecret, row.encryptedSecret),
        eq(ownerAuthenticators.lastCounter, row.lastCounter),
      ),
    );
  return changedRows(result) === 1 ? counter : null;
}
