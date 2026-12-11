import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { DeviceMeta, AuthContext } from "./session";
import { createSessionForUser } from "./session";
import {
  appSettings,
  devices,
  ownerAuthenticators,
  qrLogins,
  sessions,
  users,
} from "../db/schema";
import { changedRows, type Database, type Transaction } from "../lib/db";
import {
  generateId,
  generateOtpCode,
  generateQrLoginCode,
  sha256Hex,
  timingSafeEqual,
} from "../lib/token";
import { normalizePhone } from "../lib/phone";
import {
  configuredOwnerId,
  lockUsers,
  lockSuperAdmin,
  recentTotp,
} from "./authority";
import {
  beginOwnerEnrollment,
  confirmOwnerEnrollment,
  consumeOwnerTotp,
} from "./owner-totp";
import { OWNER_SETTING_KEY } from "./owner-setting";
import { AuthFlowError, AuthorizationError } from "./errors";
import { recordManagementEvent } from "./management";
import { loginOtpHash, normalizeQrCode } from "./qr-login";

const ENROLLMENT_SETTING_KEY = "owner_enrollment_request";
const PROOF_MS = 5 * 60_000;
const MAX_ATTEMPTS = 3;
type LoginRow = typeof qrLogins.$inferSelect;
type Proof = { identifier: string; code: string; claimSecret: string };

function validDevice(meta: DeviceMeta): boolean {
  return (
    !!meta.installationId && /^[A-Za-z0-9_-]{16,64}$/.test(meta.installationId)
  );
}
function live(row: LoginRow | undefined, now: number): row is LoginRow {
  return (
    !!row &&
    !row.claimedAt &&
    ["pending", "approved"].includes(row.status) &&
    Date.parse(row.expiresAt) > now
  );
}
async function bumpAttempt(tx: Transaction, row: LoginRow) {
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
}

type TelegramCommand = { updateId: number; sentAt: number; actorId?: string };
type EnrollmentGrant = { code: string; expiresAt: string; recovery: boolean };
export function issueOwnerEnrollment(
  db: Database,
  phone: string | undefined,
  recovery: boolean,
): Promise<EnrollmentGrant>;
export function issueOwnerEnrollment(
  db: Database,
  phone: string | undefined,
  recovery: boolean,
  telegramCommand: TelegramCommand,
): Promise<EnrollmentGrant | null>;
/** Only the authenticated private Telegram webhook may call this administrative bootstrap/recovery operation. */
export async function issueOwnerEnrollment(
  db: Database,
  phone: string | undefined,
  recovery: boolean,
  telegramCommand?: TelegramCommand,
) {
  return db.transaction(async (tx) => {
    const now = new Date();
    const at = now.toISOString();
    // Lock order matches enrollmentContext and the rest of auth/: the
    // users row first, then app_settings rows. The owner setting is
    // write-once (empty until the first issue, then never reassigned),
    // so a plain read can safely discover the owner to pre-lock; the
    // locked re-read below still decides the branch and serializes
    // competing first-owner commands.
    const discoveredId = await configuredOwnerId(tx);
    const prelocked = discoveredId
      ? (await lockUsers(tx, [discoveredId])).users.get(discoveredId)
      : undefined;
    // The one bootstrap setting serializes competing first-owner commands. It is never reassigned.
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
    if (telegramCommand) {
      const { updateId, sentAt } = telegramCommand;
      if (
        !Number.isSafeInteger(updateId) ||
        updateId < 0 ||
        !Number.isSafeInteger(sentAt) ||
        sentAt < Math.floor(now.getTime() / 1000) - 300 ||
        sentAt > Math.floor(now.getTime() / 1000) + 60
      )
        return null;
      const previous = (
        await tx
          .select({ value: appSettings.value })
          .from(appSettings)
          .where(eq(appSettings.key, "owner_enrollment_telegram_update"))
          .limit(1)
      )[0];
      const previousCommand = previous?.value.match(/^(\d+):(\d+)$/);
      if (
        previousCommand &&
        (Number(previousCommand[1]) > sentAt ||
          (Number(previousCommand[1]) === sentAt &&
            Number(previousCommand[2]) >= updateId))
      )
        return null;
    }
    let userId = setting?.value || null;
    let target: { id: string; phone: string | null } | undefined;
    if (userId) {
      // Reuse the pre-locked users row when it still matches the locked
      // setting; only a first-owner race that filled the setting after
      // the plain read needs the locking select here.
      target =
        prelocked?.id === userId
          ? prelocked
          : (
              await tx
                .select({ id: users.id, phone: users.phone })
                .from(users)
                .where(eq(users.id, userId))
                .limit(1)
                .for("update")
            )[0];
      if (!target?.phone || (phone && phone !== target.phone))
        throw new AuthFlowError("invalid_request");
      const credential = (
        await tx
          .select({ secret: ownerAuthenticators.encryptedSecret })
          .from(ownerAuthenticators)
          .where(eq(ownerAuthenticators.userId, userId))
          .limit(1)
      )[0];
      if (!recovery && credential?.secret)
        throw new AuthFlowError("invalid_request");
    } else {
      if (recovery || !phone || normalizePhone(phone) !== phone)
        throw new AuthFlowError("invalid_request");
      target = (
        await tx
          .select({ id: users.id, phone: users.phone })
          .from(users)
          .where(eq(users.phone, phone))
          .limit(1)
          .for("update")
      )[0];
      if (!target) {
        const existing = (
          await tx.select({ id: users.id }).from(users).limit(1)
        )[0];
        if (existing) throw new AuthFlowError("invalid_request");
        userId = generateId();
        await tx.insert(users).values({
          id: userId,
          phone,
          name: "Super Admin",
          status: "pending",
          role: "staff",
          createdAt: at,
          updatedAt: at,
        });
        target = { id: userId, phone };
      }
      userId = target.id;
      await tx
        .update(appSettings)
        .set({ value: userId, updatedAt: at })
        .where(
          and(
            eq(appSettings.key, OWNER_SETTING_KEY),
            eq(appSettings.value, ""),
          ),
        );
    }
    if (!userId || !target?.phone)
      throw new AuthFlowError("auth_not_ready", 503);
    const id = generateId();
    const code = generateOtpCode();
    const expiresAt = new Date(now.getTime() + PROOF_MS).toISOString();
    await tx.insert(qrLogins).values({
      id,
      code: generateQrLoginCode(),
      claimSecretHash: "",
      deviceLabel: "",
      purpose: recovery ? "owner_recovery" : "owner_setup",
      targetUserId: userId,
      identifier: target.phone,
      otpHash: await loginOtpHash(id, userId, code),
      otpExpiresAt: expiresAt,
      otpSentAt: at,
      expiresAt,
      createdAt: at,
    });
    await tx
      .insert(appSettings)
      .values({ key: ENROLLMENT_SETTING_KEY, value: id, updatedAt: at })
      .onDuplicateKeyUpdate({ set: { value: id, updatedAt: at } });
    if (telegramCommand) {
      const value = `${telegramCommand.sentAt}:${telegramCommand.updateId}`;
      await tx
        .insert(appSettings)
        .values({
          key: "owner_enrollment_telegram_update",
          value,
          updatedAt: at,
        })
        .onDuplicateKeyUpdate({ set: { value, updatedAt: at } });
    }
    const telegramActorId =
      telegramCommand?.actorId &&
      /^[1-9]\d{0,15}$/.test(telegramCommand.actorId) &&
      Number.isSafeInteger(Number(telegramCommand.actorId))
        ? telegramCommand.actorId
        : undefined;
    await recordManagementEvent(tx, {
      actorSource: telegramActorId ? "telegram" : "session",
      actorId: telegramActorId ?? userId,
      ownerUserId: userId,
      action: "owner.enrollment.issue",
      subjectId: id,
      at,
    });
    return { code, expiresAt, recovery };
  });
}

async function enrollmentContext(
  tx: Transaction,
  proof: Proof,
  meta: DeviceMeta,
  now: number,
) {
  const ownerId = await configuredOwnerId(tx);
  if (
    !ownerId ||
    !validDevice(meta) ||
    !/^\d{6}$/.test(proof.code) ||
    !/^[A-Za-z0-9_-]{43}$/.test(proof.claimSecret)
  )
    return null;
  const owner = (await lockUsers(tx, [ownerId])).users.get(ownerId);
  if (
    !owner ||
    !["active", "pending"].includes(owner.status) ||
    owner.phone !== proof.identifier
  )
    return null;
  const reserved = (
    await tx
      .select()
      .from(devices)
      .where(
        and(
          eq(devices.userId, owner.id),
          eq(devices.installationId, meta.installationId ?? ""),
        ),
      )
      .limit(1)
      .for("update")
  )[0];
  const pointer = (
    await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, ENROLLMENT_SETTING_KEY))
      .limit(1)
      .for("update")
  )[0];
  if (!pointer) return null;
  const row = (
    await tx
      .select()
      .from(qrLogins)
      .where(eq(qrLogins.id, pointer.value))
      .limit(1)
      .for("update")
  )[0];
  if (
    !live(row, now) ||
    !["owner_setup", "owner_recovery"].includes(row.purpose) ||
    row.targetUserId !== ownerId ||
    row.otpAttempts >= MAX_ATTEMPTS ||
    !(Date.parse(row.otpExpiresAt ?? "") > now) ||
    !row.otpHash
  )
    return null;
  const hash = await sha256Hex(proof.claimSecret);
  if (
    row.claimSecretHash &&
    (!timingSafeEqual(hash, row.claimSecretHash) ||
      row.installationId !== meta.installationId)
  )
    return null;
  if (
    !timingSafeEqual(
      await loginOtpHash(row.id, ownerId, proof.code),
      row.otpHash,
    )
  ) {
    await bumpAttempt(tx, row);
    return null;
  }
  return { owner, row, hash, reserved };
}

export async function startOwnerEnrollment(
  db: Database,
  proof: Proof,
  meta: DeviceMeta,
  key: string | undefined,
) {
  return db.transaction(async (tx) => {
    const now = Date.now();
    const context = await enrollmentContext(tx, proof, meta, now);
    if (!context) return null;
    const { row, owner, hash } = context;
    const enrollment = await beginOwnerEnrollment(
      tx,
      owner.id,
      row.id,
      key,
      now,
    );
    if (!row.claimSecretHash) {
      const bound = await tx
        .update(qrLogins)
        .set({
          claimSecretHash: hash,
          installationId: meta.installationId,
          deviceLabel: meta.label.slice(0, 100),
          devicePlatform: meta.platform,
          deviceUserAgent: meta.userAgent?.slice(0, 500) ?? null,
        })
        .where(
          and(
            eq(qrLogins.id, row.id),
            eq(qrLogins.claimSecretHash, ""),
            isNull(qrLogins.claimedAt),
            gt(qrLogins.expiresAt, new Date(now).toISOString()),
          ),
        );
      if (changedRows(bound) !== 1) throw new AuthorizationError();
    }
    return {
      ...enrollment,
      expiresAt: new Date(
        Math.min(Date.parse(enrollment.expiresAt), Date.parse(row.expiresAt)),
      ).toISOString(),
      requestId: row.id,
    };
  });
}

export async function finishOwnerEnrollment(
  db: Database,
  proof: Proof & { totp: string; requestId: string },
  meta: DeviceMeta,
  key: string | undefined,
) {
  return db.transaction(async (tx) => {
    const now = Date.now();
    const context = await enrollmentContext(tx, proof, meta, now);
    if (
      !context ||
      context.row.id !== proof.requestId ||
      !context.row.claimSecretHash
    )
      return null;
    const { row, owner, reserved } = context;
    const accepted = await confirmOwnerEnrollment(
      tx,
      owner.id,
      row.id,
      proof.totp,
      key,
      now,
    );
    if (accepted === null) {
      await bumpAttempt(tx, row);
      return null;
    }
    const at = new Date(now).toISOString();
    const claimed = await tx
      .update(qrLogins)
      .set({ claimedAt: at, status: "claimed" })
      .where(
        and(
          eq(qrLogins.id, row.id),
          isNull(qrLogins.claimedAt),
          eq(qrLogins.claimSecretHash, context.hash),
          gt(qrLogins.expiresAt, at),
        ),
      );
    if (changedRows(claimed) !== 1) throw new AuthorizationError();
    await tx
      .update(users)
      .set({
        role: "super_admin",
        status: "active",
        approvedBy: owner.id,
        approvedAt: at,
        permissionVersion: owner.permissionVersion + 1,
        updatedAt: at,
      })
      .where(eq(users.id, owner.id));
    // Invalidate existing tokens without deleting devices, audit history or stock.
    await tx
      .update(sessions)
      .set({ revokedAt: at })
      .where(
        and(
          isNull(sessions.revokedAt),
          inArray(
            sessions.deviceId,
            tx
              .select({ id: devices.id })
              .from(devices)
              .where(eq(devices.userId, owner.id)),
          ),
        ),
      );
    const session = await createSessionForUser(
      tx,
      owner.id,
      {
        ...meta,
        label: row.deviceLabel,
        platform: row.devicePlatform,
        userAgent: row.deviceUserAgent ?? undefined,
      },
      { approvedAt: at, totpVerifiedAt: at },
      {
        userId: owner.id,
        installationId: meta.installationId ?? null,
        device: reserved,
      },
    );
    return { userId: owner.id, session };
  });
}

/** A valid TOTP is consumed before Telegram can be requested, preventing anonymous notification spam. */
export async function proveOwnerLogin(
  db: Database,
  input: {
    code: string;
    claimSecret: string;
    totp: string;
    method: "telegram" | "device";
  },
  meta: DeviceMeta,
  key: string | undefined,
) {
  const code = normalizeQrCode(input.code);
  if (!code || !validDevice(meta)) return null;
  return db.transaction(async (tx) => {
    const ownerId = await configuredOwnerId(tx);
    if (!ownerId) return null;
    const owner = (await lockUsers(tx, [ownerId])).users.get(ownerId);
    if (!owner || owner.role !== "super_admin" || owner.status !== "active")
      return null;
    const row = (
      await tx
        .select()
        .from(qrLogins)
        .where(eq(qrLogins.code, code))
        .limit(1)
        .for("update")
    )[0];
    const now = Date.now();
    if (
      !live(row, now) ||
      row.purpose !== "owner" ||
      row.status !== "pending" ||
      row.installationId !== meta.installationId ||
      (row.identifier && row.identifier !== owner.phone) ||
      !timingSafeEqual(row.claimSecretHash, await sha256Hex(input.claimSecret))
    )
      return null;
    // A new request cannot reset guesses against the same authenticator: the route also has an owner-wide durable budget.
    const accepted = await consumeOwnerTotp(tx, ownerId, input.totp, key, now);
    if (accepted === null) return null;
    const at = new Date(now).toISOString();
    const otp = input.method === "telegram" ? generateOtpCode() : undefined;
    const updated = await tx
      .update(qrLogins)
      .set({
        totpVerifiedAt: at,
        ...(otp
          ? {
              status: "approved",
              targetUserId: ownerId,
              targetPermissionVersion: owner.permissionVersion,
              grantedTo: ownerId,
              approvedBy: ownerId,
              approvedAt: at,
              approverPermissionVersion: owner.permissionVersion,
              approvalMethod: "owner_telegram",
              claimMethod: "otp",
              otpHash: await loginOtpHash(row.id, ownerId, otp),
              otpExpiresAt: new Date(now + PROOF_MS).toISOString(),
              otpSentAt: at,
            }
          : {}),
      })
      .where(
        and(
          eq(qrLogins.id, row.id),
          eq(qrLogins.status, "pending"),
          isNull(qrLogins.claimedAt),
          gt(qrLogins.expiresAt, at),
        ),
      );
    if (changedRows(updated) !== 1) throw new AuthorizationError();
    if (otp) {
      await recordManagementEvent(tx, {
        actorSource: "session",
        actorId: ownerId,
        ownerUserId: ownerId,
        action: "owner.otp.issue",
        subjectId: row.id,
        at,
      });
    }
    return { otp, expiresAt: row.expiresAt };
  });
}

export async function refreshOwnerProof(
  db: Database,
  auth: AuthContext,
  code: string,
  key: string | undefined,
) {
  return db.transaction(async (tx) => {
    const authority = await lockSuperAdmin(tx, auth);
    // Existing recent proof is enough for a security action; a fresh proof explicitly consumes a new authenticator counter.
    if ((await consumeOwnerTotp(tx, auth.userId, code, key)) === null)
      return false;
    const at = new Date().toISOString();
    await tx
      .update(sessions)
      .set({ totpVerifiedAt: at })
      .where(
        and(eq(sessions.id, authority.session.id), isNull(sessions.revokedAt)),
      );
    return true;
  });
}

export function requireRecentOwnerProof(verifiedAt: string | null): void {
  if (!recentTotp(verifiedAt))
    throw new AuthFlowError("recent_totp_required", 403);
}
