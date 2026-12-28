/**
 * Created codes: what a trusted person makes for someone who cannot request a
 * code, and what /setup makes for the developer. Each is a login_codes row of
 * that user, accepted by the normal claim of any sign-in the person starts.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { IssuedCode } from "@kataria-syntex/shared/users";
import { loginCodes } from "../db/schema";
import type { Transaction } from "../lib/db";
import { generateId, generateLoginCode, sha256Hex } from "../lib/token";
import { keyedCodeHash } from "./admission";

export const CREATED_CODE_TTL_MS = 10 * 60_000;
export const SETUP_CODE_TTL_MS = 5 * 60_000;
/** Total wrong guesses one created code survives: a stranger cannot burn it with a few tries. */
export const CREATED_CODE_ATTEMPTS = 100;

/** One per person, so a new code can retire the old one. */
export const createdCodeBudgetKey = (userId: string) =>
  `created-code:${userId}`;

export function createdCodeHash(
  secret: string | undefined,
  rowId: string,
  userId: string,
  code: string,
): Promise<string> {
  return keyedCodeHash(secret, JSON.stringify([rowId, userId, code]));
}

/** The caller holds the user's row lock, which also serializes two creations. */
export async function issueCodeInTx(
  tx: Transaction,
  user: {
    id: string;
    authVersion: number;
    phone: string | null;
    email: string | null;
  },
  secret: string | undefined,
  lifetimeMs: number,
): Promise<IssuedCode> {
  const now = Date.now();
  const at = new Date(now).toISOString();
  const expiresAt = new Date(now + lifetimeMs).toISOString();
  const id = generateId();
  const code = generateLoginCode();
  // Hashing first fails closed before anything is written.
  const [otpHash, identifierHash] = await Promise.all([
    createdCodeHash(secret, id, user.id, code),
    sha256Hex(user.phone ? `phone:${user.phone}` : `email:${user.email}`),
  ]);
  const budgetKey = createdCodeBudgetKey(user.id);
  await tx
    .update(loginCodes)
    .set({ consumedAt: at })
    .where(
      and(
        eq(loginCodes.userId, user.id),
        eq(loginCodes.budgetKey, budgetKey),
        isNull(loginCodes.consumedAt),
      ),
    );
  await tx.insert(loginCodes).values({
    id,
    userId: user.id,
    authVersion: user.authVersion,
    identifierHash,
    budgetKey,
    claimSecretHash: "",
    installationId: "",
    deviceLabel: "",
    otpHash,
    attempts: 0,
    createdAt: at,
    expiresAt,
  });
  return { code, expiresAt };
}
