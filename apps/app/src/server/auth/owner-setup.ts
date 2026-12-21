import { and, eq, isNull, sql } from "drizzle-orm";
import { appSettings, loginCodes, users } from "../db/schema";
import { changedRows, type Database, type Transaction } from "../lib/db";
import { generateId, generateStaffOtpCode, sha256Hex } from "../lib/token";
import { normalizePhone } from "../lib/phone";
import { lockUsers } from "./authority";
import { AuthFlowError } from "./errors";
import { OWNER_SETTING_KEY } from "./owner-setting";

const SETUP_TTL_MS = 5 * 60_000;
const OWNER_SETUP_BUDGET_PREFIX = "setup-code:";

export function ownerSetupBudgetKey(ownerId: string): string {
  return `${OWNER_SETUP_BUDGET_PREFIX}${ownerId}`;
}

export function ownerSetupCodeHash(
  setupId: string,
  ownerId: string,
  code: string,
): Promise<string> {
  return sha256Hex(JSON.stringify(["owner-setup", setupId, ownerId, code]));
}

/**
 * First-owner setup inside the caller's transaction. Creates the pending owner
 * account on an empty database, records it as the configured primary owner
 * and mints an 8-digit setup code stored only as a hash. A repeated /setup
 * re-issues a code only for the same still-pending owner and mobile number.
 *
 * The setup code row lives in login_codes with the owner's user id and the
 * deterministic budget key `setup-code:<userId>`. A login start for the
 * pending owner creates a normal challenge bound to that owner, and the claim
 * verifies the entered code against this setup row, then activates the owner
 * and signs them in.
 */
export async function startOwnerSetupInTx(
  tx: Transaction,
  mobile: string,
): Promise<{ ownerId: string; code: string; expiresAt: string }> {
  const phone = normalizePhone(mobile);
  if (!phone) throw new AuthFlowError("invalid_request");
  const now = Date.now();
  const at = new Date(now).toISOString();
  // The one bootstrap setting serializes competing first-owner commands.
  // It is write-once: empty until the first setup, then never reassigned.
  await tx
    .insert(appSettings)
    .values({ key: OWNER_SETTING_KEY, value: "", updatedAt: at })
    .onDuplicateKeyUpdate({ set: { key: sql`${appSettings.key}` } });
  const setting = (
    await tx
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, OWNER_SETTING_KEY))
      .limit(1)
      .for("update")
  )[0];
  let ownerId = setting?.value || null;
  let authVersion = 1;
  if (ownerId) {
    // A setup already began: only the same pending owner may re-issue.
    const target = (await lockUsers(tx, [ownerId])).get(ownerId);
    if (!target || target.phone !== phone || target.status !== "pending")
      throw new AuthFlowError("invalid_request");
    authVersion = target.authVersion;
  } else {
    // Initial setup runs only on an empty database: zero users, no owner.
    const existing = (
      await tx.select({ id: users.id }).from(users).limit(1)
    )[0];
    if (existing) throw new AuthFlowError("invalid_request");
    ownerId = generateId();
    await tx.insert(users).values({
      id: ownerId,
      phone,
      email: null,
      name: "Owner",
      status: "pending",
      authVersion: 1,
      createdAt: at,
      updatedAt: at,
    });
    const claimed = await tx
      .update(appSettings)
      .set({ value: ownerId, updatedAt: at })
      .where(
        and(eq(appSettings.key, OWNER_SETTING_KEY), eq(appSettings.value, "")),
      );
    if (changedRows(claimed) !== 1) throw new AuthFlowError("invalid_request");
  }
  const expiresAt = new Date(now + SETUP_TTL_MS).toISOString();
  const budgetKey = ownerSetupBudgetKey(ownerId);
  // One live setup code at a time.
  await tx
    .update(loginCodes)
    .set({ consumedAt: at })
    .where(
      and(
        eq(loginCodes.userId, ownerId),
        eq(loginCodes.budgetKey, budgetKey),
        isNull(loginCodes.consumedAt),
      ),
    );
  const id = generateId();
  const otp = generateStaffOtpCode();
  await tx.insert(loginCodes).values({
    id,
    userId: ownerId,
    authVersion,
    identifierHash: await sha256Hex(`phone:${phone}`),
    budgetKey,
    claimSecretHash: "",
    installationId: "",
    deviceLabel: "",
    otpHash: await ownerSetupCodeHash(id, ownerId, otp),
    attempts: 0,
    createdAt: at,
    expiresAt,
  });
  return { ownerId, code: otp, expiresAt };
}

/**
 * Minimal first-owner setup for the private Telegram /setup command on an
 * empty database. The caller delivers the returned code only in the verified
 * private chat; it never appears in an HTTP response, log or diagnostic.
 */
export async function startOwnerSetup(
  db: Database,
  mobile: string,
): Promise<{ code: string; expiresAt: string }> {
  return db.transaction(async (tx) => {
    const started = await startOwnerSetupInTx(tx, mobile);
    return { code: started.code, expiresAt: started.expiresAt };
  });
}
