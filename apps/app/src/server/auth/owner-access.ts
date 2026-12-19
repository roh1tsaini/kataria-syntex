import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type {
  OwnerProofStartResult,
  OwnerProofVerifyResult,
} from "@kataria-syntex/shared/auth";
import { appSettings, qrLogins, users } from "../db/schema";
import { changedRows, type Database } from "../lib/db";
import {
  generateId,
  generateQrLoginCode,
  generateStaffOtpCode,
  timingSafeEqual,
} from "../lib/token";
import { normalizePhone } from "../lib/phone";
import { sendOwnerPrivateMessage } from "../lib/telegram";
import type { Env } from "../env";
import { lockSuperAdmin, lockUsers } from "./authority";
import {
  markOwnerProofVerified,
  OWNER_PROOF_RECENCY_MS,
  type AuthContext,
} from "./session";
import { AuthFlowError, AuthorizationError } from "./errors";
import { recordManagementEvent } from "./management";
import { OWNER_SETTING_KEY } from "./owner-setting";
import { loginOtpHash } from "./qr-login";

/**
 * Owner access without any authenticator: every owner code is a single-use
 * 8-digit code delivered only to the owner's private chat, through
 * sendOwnerPrivateMessage for sign-in and proof codes and through the
 * verified private-chat caller for the /setup code. Codes exist in the
 * database only as a hash, never appear in an HTTP response, log or
 * diagnostic, and never go to the staff group or to allowlisted
 * administrators.
 */

const PROOF_TTL_MS = 5 * 60_000;
const PROOF_ATTEMPTS = 5;

/**
 * Starts an owner step-up proof for the authenticated configured owner.
 * Creates a qr_logins row (purpose "owner_proof", claimMethod "otp") and
 * delivers the code only through the owner's private chat. One live proof
 * code exists at a time: a new start retires earlier ones.
 */
export async function startOwnerProof(
  db: Database,
  auth: AuthContext,
  env: Pick<Env, "TELEGRAM_ADMIN_ID" | "TELEGRAM_BOT_TOKEN">,
): Promise<OwnerProofStartResult> {
  const issued = await db.transaction(async (tx) => {
    // Authenticated owner only; this holds the user and session locks.
    const authority = await lockSuperAdmin(tx, auth);
    const now = Date.now();
    const at = new Date(now).toISOString();
    const expiresAt = new Date(now + PROOF_TTL_MS).toISOString();
    await tx
      .update(qrLogins)
      .set({ claimedAt: at, status: "claimed" })
      .where(
        and(
          eq(qrLogins.purpose, "owner_proof"),
          eq(qrLogins.targetUserId, auth.userId),
          isNull(qrLogins.claimedAt),
        ),
      );
    const id = generateId();
    const otp = generateStaffOtpCode();
    await tx.insert(qrLogins).values({
      id,
      code: generateQrLoginCode(),
      claimSecretHash: "",
      deviceLabel: "",
      purpose: "owner_proof",
      claimMethod: "otp",
      status: "pending",
      targetUserId: auth.userId,
      targetPermissionVersion: authority.actor.permissionVersion,
      otpHash: await loginOtpHash(id, auth.userId, otp),
      otpAttempts: 0,
      otpExpiresAt: expiresAt,
      otpSentAt: at,
      expiresAt,
      createdAt: at,
    });
    await recordManagementEvent(tx, {
      actorSource: "session",
      actorId: auth.userId,
      ownerUserId: auth.userId,
      action: "owner.otp.issue",
      subjectId: id,
      at,
    });
    return { otp, expiresAt };
  });
  // The code leaves this module only through the owner's private delivery path.
  const delivered = await sendOwnerPrivateMessage(
    env,
    `Threads owner proof\nCode: ${issued.otp}\nExpires in 5 minutes. Enter it in the app to confirm a sensitive action. Never share this code.`,
  );
  return {
    expiresAt: issued.expiresAt,
    delivery: delivered ? "delivered" : "unavailable",
  };
}

/**
 * Verifies an owner step-up proof code for the authenticated configured
 * owner. The code check, the consumption compare-and-set and the session
 * proof stamp commit or roll back in one transaction that holds the session
 * lock. Returns null on any failure so the route answers a generic invalid
 * code.
 */
export async function verifyOwnerProof(
  db: Database,
  auth: AuthContext,
  code: string,
): Promise<OwnerProofVerifyResult | null> {
  if (!/^\d{8}$/.test(code)) return null;
  return db.transaction(async (tx) => {
    const authority = await lockSuperAdmin(tx, auth);
    const at = new Date().toISOString();
    const row = (
      await tx
        .select()
        .from(qrLogins)
        .where(
          and(
            eq(qrLogins.purpose, "owner_proof"),
            eq(qrLogins.targetUserId, auth.userId),
            isNull(qrLogins.claimedAt),
          ),
        )
        .orderBy(desc(qrLogins.createdAt))
        .limit(1)
        .for("update")
    )[0];
    if (
      !row ||
      row.status !== "pending" ||
      row.claimMethod !== "otp" ||
      row.targetPermissionVersion !== authority.actor.permissionVersion ||
      row.otpAttempts >= PROOF_ATTEMPTS ||
      !row.otpHash ||
      !row.otpExpiresAt ||
      row.otpExpiresAt <= at ||
      row.expiresAt <= at
    )
      return null;
    if (
      !timingSafeEqual(
        row.otpHash,
        await loginOtpHash(row.id, auth.userId, code),
      )
    ) {
      await tx
        .update(qrLogins)
        .set({ otpAttempts: row.otpAttempts + 1 })
        .where(
          and(
            eq(qrLogins.id, row.id),
            eq(qrLogins.otpAttempts, row.otpAttempts),
            isNull(qrLogins.claimedAt),
          ),
        );
      return null;
    }
    const consumed = await tx
      .update(qrLogins)
      .set({ claimedAt: at, status: "claimed", totpVerifiedAt: at })
      .where(
        and(
          eq(qrLogins.id, row.id),
          eq(qrLogins.status, "pending"),
          isNull(qrLogins.claimedAt),
          gt(qrLogins.otpExpiresAt, at),
          lt(qrLogins.otpAttempts, PROOF_ATTEMPTS),
        ),
      );
    if (changedRows(consumed) !== 1) return null;
    // Stamp the proof inside this same transaction, which holds the session lock.
    const stamped = await markOwnerProofVerified(tx, authority.session.id, at);
    if (!stamped) throw new AuthorizationError();
    return {
      ok: true as const,
      validForSeconds: Math.floor(OWNER_PROOF_RECENCY_MS / 1000),
    };
  });
}

/**
 * Minimal first-owner setup for the private Telegram /setup command on an
 * empty database. Only the authenticated private webhook may call this: the
 * caller must have verified the webhook secret, the sender being the primary
 * owner chat (TELEGRAM_ADMIN_ID) and the command freshness, and must deliver
 * the returned code only in that same private chat, never in the group or to
 * allowlisted administrators. Creates the pending owner when the database
 * has zero users and no configured owner, and returns the personal 8-digit
 * code for the caller to deliver. There is no authenticator seed and no TOTP
 * anywhere in this flow. A repeated /setup re-issues a code only for the
 * same still-pending owner and mobile number.
 *
 * Replay protection: a retried Telegram webhook update (same or older
 * sentAt/updateId than the last completed setup command) returns null
 * silently and changes nothing.
 *
 * The created row (purpose "owner_setup", claimMethod "otp", status
 * "pending", identifier set to the mobile number) is completed through the
 * unified login flow: a start for the pending owner's mobile binds a
 * staff_logins challenge to the owner, and the claim verifies the code with
 * loginOtpHash on this row and activates the owner in the same transaction
 * (claimOwnerSetupChallenge in otp-login.ts).
 */
export type OwnerSetupCommand = {
  updateId: number;
  sentAt: number;
  actorId: string;
};

const SETUP_UPDATE_SETTING_KEY = "owner_setup_telegram_update";

export async function startOwnerSetup(
  db: Database,
  mobile: string,
  command: OwnerSetupCommand,
): Promise<{ code: string; expiresAt: string } | null> {
  const phone = normalizePhone(mobile);
  if (!phone) throw new AuthFlowError("invalid_request");
  const now = Date.now();
  const nowSeconds = Math.floor(now / 1000);
  // A forged or stale command is answered with silence, exactly like a
  // replayed one: null changes nothing.
  if (
    !Number.isSafeInteger(command.updateId) ||
    command.updateId < 0 ||
    !Number.isSafeInteger(command.sentAt) ||
    command.sentAt < nowSeconds - 300 ||
    command.sentAt > nowSeconds + 60 ||
    !/^[1-9]\d{0,15}$/.test(command.actorId) ||
    !Number.isSafeInteger(Number(command.actorId))
  )
    return null;
  return db.transaction(async (tx) => {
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
    // Replay guard, serialized by the owner setting row lock above: a command
    // older than the last completed setup command changes nothing.
    const previous = (
      await tx
        .select({ value: appSettings.value })
        .from(appSettings)
        .where(eq(appSettings.key, SETUP_UPDATE_SETTING_KEY))
        .limit(1)
    )[0];
    const previousCommand = previous?.value.match(/^(\d+):(\d+)$/);
    if (
      previousCommand &&
      (Number(previousCommand[1]) > command.sentAt ||
        (Number(previousCommand[1]) === command.sentAt &&
          Number(previousCommand[2]) >= command.updateId))
    )
      return null;
    let ownerId = setting?.value || null;
    if (ownerId) {
      // A setup already began: only the same pending owner may re-issue.
      const target = (await lockUsers(tx, [ownerId])).get(ownerId);
      if (!target || target.phone !== phone || target.status !== "pending")
        throw new AuthFlowError("invalid_request");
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
        name: "Super Admin",
        status: "pending",
        role: "staff",
        createdAt: at,
        updatedAt: at,
      });
      const claimed = await tx
        .update(appSettings)
        .set({ value: ownerId, updatedAt: at })
        .where(
          and(
            eq(appSettings.key, OWNER_SETTING_KEY),
            eq(appSettings.value, ""),
          ),
        );
      if (changedRows(claimed) !== 1)
        throw new AuthFlowError("invalid_request");
    }
    const expiresAt = new Date(now + PROOF_TTL_MS).toISOString();
    // One live setup code at a time.
    await tx
      .update(qrLogins)
      .set({ claimedAt: at, status: "claimed" })
      .where(
        and(
          eq(qrLogins.purpose, "owner_setup"),
          eq(qrLogins.targetUserId, ownerId),
          isNull(qrLogins.claimedAt),
        ),
      );
    const id = generateId();
    const otp = generateStaffOtpCode();
    await tx.insert(qrLogins).values({
      id,
      code: generateQrLoginCode(),
      claimSecretHash: "",
      deviceLabel: "",
      purpose: "owner_setup",
      claimMethod: "otp",
      status: "pending",
      targetUserId: ownerId,
      identifier: phone,
      otpHash: await loginOtpHash(id, ownerId, otp),
      otpAttempts: 0,
      otpExpiresAt: expiresAt,
      otpSentAt: at,
      expiresAt,
      createdAt: at,
    });
    // Record the completed command so a retried webhook update re-issues
    // nothing. Written only on the success path; a failed command rolls back.
    const marker = `${command.sentAt}:${command.updateId}`;
    await tx
      .insert(appSettings)
      .values({ key: SETUP_UPDATE_SETTING_KEY, value: marker, updatedAt: at })
      .onDuplicateKeyUpdate({ set: { value: marker, updatedAt: at } });
    await recordManagementEvent(tx, {
      actorSource: "telegram",
      actorId: command.actorId,
      ownerUserId: ownerId,
      action: "owner.otp.issue",
      subjectId: id,
      at,
    });
    // The code goes to the caller for delivery in the verified private chat;
    // it never appears in an HTTP response, log or diagnostic.
    return { code: otp, expiresAt };
  });
}
