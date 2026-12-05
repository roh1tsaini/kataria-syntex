import { and, eq, isNull, gt } from "drizzle-orm";
import type { QrLoginInfo } from "@kataria-syntex/shared/devices";
import { changedRows, type Db, type Database } from "../lib/db";
import { devices, qrLogins, users } from "../db/schema";
import {
  generateId,
  generateQrLoginCode,
  generateOtpCode,
  sha256Hex,
  timingSafeEqual,
} from "../lib/token";
import { toIso, toDate } from "../lib/datetime";
import type { Identifier } from "../lib/identifier";
import {
  createSessionForUser,
  type DeviceMeta,
  type AuthContext,
} from "./session";
import {
  configuredOwnerId,
  lockUsers,
  lockDevices,
  lockSessionAuthority,
  lockSuperAdmin,
  recentTotp,
} from "./authority";
import { AuthorizationError } from "./permissions";
import { AuthFlowError } from "./errors";
import { recordManagementEvent } from "./management";
import { detectIdentifier } from "../lib/identifier";

const QR_TTL_SECONDS = 10 * 60;
/** QR requests exist only for owner device proof; staff sign in with OTP. */
const OWNER_QR_PURPOSE = "owner";

export async function createQrLogin(
  d: Db,
  ident: Identifier | null,
  claimSecretHash: string,
  meta: DeviceMeta,
): Promise<{ id: string; code: string; expiresAt: Date }> {
  if (
    !/^[a-f0-9]{64}$/.test(claimSecretHash) ||
    !["web", "desktop", "android"].includes(meta.platform) ||
    (meta.installationId !== undefined &&
      !/^[A-Za-z0-9_-]{16,64}$/.test(meta.installationId))
  )
    throw new AuthFlowError("invalid_request");
  const now = new Date();
  const nowIso = toIso(now);
  const id = generateId();
  const code = generateQrLoginCode();
  const expiresAt = new Date(now.getTime() + QR_TTL_SECONDS * 1000);

  await d.insert(qrLogins).values({
    id,
    code,
    claimSecretHash,
    deviceLabel: meta.label.slice(0, 100),
    requestedName: null,
    devicePlatform: meta.platform.slice(0, 10),
    installationId: meta.installationId ?? null,
    deviceUserAgent: meta.userAgent?.slice(0, 500) ?? null,
    purpose: OWNER_QR_PURPOSE,
    status: "pending",
    identifier: ident?.value ?? null,
    grantedTo: null,
    approvedBy: null,
    approvedAt: null,
    claimedAt: null,
    expiresAt: toIso(expiresAt),
    createdAt: nowIso,
  });
  return { id, code, expiresAt };
}

/** Private info for the Super Admin approve page — who is asking, and whose account.
 *  Keyed by the request id the QR URL carries; never exposes the code. */
export async function qrLoginInfo(
  d: Db,
  request: string | { code: string },
): Promise<QrLoginInfo> {
  const rows = await d
    .select()
    .from(qrLogins)
    .where(
      typeof request === "string"
        ? eq(qrLogins.id, request)
        : eq(qrLogins.code, normalizeQrCode(request.code)),
    )
    .limit(1);
  const row = rows[0];
  if (
    !row ||
    row.claimedAt ||
    row.purpose !== OWNER_QR_PURPOSE ||
    !["pending", "approved"].includes(row.status)
  )
    return { status: "not_found", targetName: null, deviceLabel: null };
  if (
    !Number.isFinite(Date.parse(row.expiresAt)) ||
    Date.parse(row.expiresAt) <= Date.now()
  )
    return { status: "expired", targetName: null, deviceLabel: null };

  // Name the requesting device, never just the account: an approve screen that
  // only reads "log in as <you>" looks identical whether the QR came from your
  // own second device or from someone else's link.
  const deviceLabel = row.deviceLabel || null;

  const details = {
    purpose: "owner" as const,
    requestedName: row.requestedName,
    identifier: row.identifier,
    ownerProofReady: recentTotp(row.totpVerifiedAt),
  };
  if (!row.identifier)
    return {
      ...details,
      status: row.status as "pending" | "approved",
      targetName: null,
      deviceLabel,
    };

  // Named login — resolve the display name of the account to be granted.
  const identifier = detectIdentifier(row.identifier);
  if (!identifier)
    return {
      ...details,
      status: row.status as "pending" | "approved",
      targetName: null,
      deviceLabel,
    };
  const column =
    identifier.type === "email"
      ? users.email
      : identifier.type === "username"
        ? users.username
        : users.phone;
  const userRows = await d
    .select({ name: users.name })
    .from(users)
    .where(eq(column, identifier.value));
  const user = userRows[0];
  if (!user)
    return {
      ...details,
      status: row.status as "pending" | "approved",
      targetName: null,
      deviceLabel,
    };
  return {
    ...details,
    status: row.status as "pending" | "approved",
    targetName: user.name,
    deviceLabel,
  };
}

type QrApproveResult =
  | {
      kind: "ok";
      grantedTo: string;
      grantedName: string | null;
      phone: string | null;
      otp?: string;
    }
  | { kind: "expired" }
  | { kind: "not_found" }
  | { kind: "unknown_target" }
  | { kind: "already_approved" }
  | { kind: "code_mismatch" };

type QrApproveRef = { id: string; suffix: string } | { code: string };
export function normalizeQrCode(value: string): string {
  const raw = value.replace(/[\s-]/g, "").toUpperCase();
  if (!/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{16}$/.test(raw)) return "";
  return raw.match(/.{1,4}/g)?.join("-") ?? "";
}
function suffixMatches(code: string, input: string): boolean {
  return timingSafeEqual(
    code.replace(/-/g, "").slice(-4),
    input.replace(/[\s-]/g, "").toUpperCase(),
  );
}
export function loginOtpHash(
  requestId: string,
  userId: string,
  code: string,
): Promise<string> {
  return sha256Hex(`qr-login:${requestId}:${userId}:${code}`);
}

export async function approveQrLogin(
  d: Database,
  ref: QrApproveRef,
  auth: AuthContext,
  targetUserId: string,
  options?: { claimMethod?: "qr" | "otp" },
): Promise<QrApproveResult> {
  try {
    return await d.transaction(async (tx) => {
      const authority = await lockSuperAdmin(tx, auth, targetUserId);
      const row = (
        await tx
          .select()
          .from(qrLogins)
          .where(
            "id" in ref
              ? eq(qrLogins.id, ref.id)
              : eq(qrLogins.code, normalizeQrCode(ref.code)),
          )
          .limit(1)
          .for("update")
      )[0];
      if (!row || row.claimedAt || row.purpose !== OWNER_QR_PURPOSE)
        return { kind: "not_found" };
      if (toDate(row.expiresAt).getTime() <= Date.now())
        return { kind: "expired" };
      const target = authority.users.get(targetUserId);
      if (
        !target ||
        target.id !== auth.userId ||
        target.role !== "super_admin" ||
        target.status !== "active" ||
        !Number.isSafeInteger(target.permissionVersion) ||
        target.permissionVersion < 1 ||
        !recentTotp(row.totpVerifiedAt) ||
        (row.identifier && row.identifier !== target.phone)
      )
        return { kind: "unknown_target" };
      if ("suffix" in ref && !suffixMatches(row.code, ref.suffix))
        return { kind: "code_mismatch" };
      if (row.status !== "pending") return { kind: "already_approved" };
      const now = new Date();
      const method = options?.claimMethod ?? "qr";
      const otp = method === "otp" ? generateOtpCode() : undefined;
      const updated = await tx
        .update(qrLogins)
        .set({
          status: "approved",
          grantedTo: target.id,
          targetUserId: target.id,
          targetPermissionVersion: target.permissionVersion,
          approvedBy: auth.userId,
          approvedAt: toIso(now),
          approvedDeviceId: auth.deviceId,
          approvedSessionId: auth.sessionId,
          approverPermissionVersion: auth.permissionVersion,
          approvalMethod: "session",
          claimMethod: method,
          otpHash: otp ? await loginOtpHash(row.id, target.id, otp) : null,
          otpAttempts: 0,
          otpExpiresAt: otp ? toIso(new Date(now.getTime() + 300_000)) : null,
          otpSentAt: otp ? toIso(now) : null,
        })
        .where(
          and(
            eq(qrLogins.id, row.id),
            eq(qrLogins.status, "pending"),
            isNull(qrLogins.claimedAt),
            gt(qrLogins.expiresAt, toIso(now)),
          ),
        );
      if (changedRows(updated) !== 1) return { kind: "already_approved" };
      if (otp) {
        await recordManagementEvent(tx, {
          actorSource: "session",
          actorId: auth.userId,
          ownerUserId: auth.userId,
          action: "owner.otp.issue",
          subjectId: row.id,
          at: toIso(now),
        });
      }
      return {
        kind: "ok",
        grantedTo: target.id,
        grantedName: target.name,
        phone: target.phone,
        ...(otp ? { otp } : {}),
      };
    });
  } catch (error) {
    if (error instanceof AuthorizationError) return { kind: "unknown_target" };
    throw error;
  }
}

type QrClaimResult =
  | {
      status: "pending";
      reason?: "otp_required" | "invalid_proof" | "otp_expired";
    }
  | { status: "expired" }
  | { status: "not_found" }
  | { status: "ok"; userId: string; session: { token: string } };

export async function claimQrLogin(
  d: Database,
  code: string,
  claimSecretHash: string | null,
  meta: DeviceMeta,
  otp?: string,
): Promise<QrClaimResult> {
  const normalizedCode = normalizeQrCode(code);
  if (!normalizedCode) return { status: "not_found" };
  const initial = (
    await d
      .select()
      .from(qrLogins)
      .where(eq(qrLogins.code, normalizedCode))
      .limit(1)
  )[0];
  if (!initial || initial.claimedAt) return { status: "not_found" };
  if (
    !Number.isFinite(Date.parse(initial.expiresAt)) ||
    Date.parse(initial.expiresAt) <= Date.now()
  )
    return { status: "expired" };
  if (
    !claimSecretHash ||
    !timingSafeEqual(initial.claimSecretHash, claimSecretHash)
  )
    return { status: "pending", reason: "invalid_proof" };
  if (initial.installationId && initial.installationId !== meta.installationId)
    return { status: "pending", reason: "invalid_proof" };
  if (initial.purpose !== OWNER_QR_PURPOSE) return { status: "not_found" };
  if (
    initial.status !== "approved" ||
    !initial.targetUserId ||
    !initial.approvedBy
  )
    return { status: "pending" };
  const approverId = initial.approvedBy;
  const targetId = initial.targetUserId;
  try {
    return await d.transaction(async (tx) => {
      const locked = await lockUsers(tx, [approverId, targetId]);
      const ownerId = await configuredOwnerId(tx);
      const actor = locked.get(approverId);
      const target = locked.get(targetId);
      if (
        !actor ||
        actor.id !== ownerId ||
        actor.role !== "super_admin" ||
        actor.status !== "active" ||
        !target ||
        target.id !== actor.id ||
        target.role !== "super_admin" ||
        target.status !== "active" ||
        initial.approvedBy !== actor.id ||
        initial.targetUserId !== target.id ||
        initial.targetPermissionVersion !== target.permissionVersion ||
        initial.approverPermissionVersion !== actor.permissionVersion
      )
        return { status: "pending" };
      const targetDevice = initial.installationId
        ? (
            await tx
              .select({ id: devices.id })
              .from(devices)
              .where(
                and(
                  eq(devices.userId, target.id),
                  eq(devices.installationId, initial.installationId),
                ),
              )
              .limit(1)
          )[0]
        : undefined;
      const deviceRefs = targetDevice
        ? [{ userId: target.id, deviceId: targetDevice.id }]
        : [];
      if (initial.approvalMethod === "session" && initial.approvedDeviceId)
        deviceRefs.push({
          userId: actor.id,
          deviceId: initial.approvedDeviceId,
        });
      const prelockedDevices = await lockDevices(tx, deviceRefs);
      if (targetDevice && !prelockedDevices.has(targetDevice.id))
        return { status: "pending" };
      if (initial.approvalMethod === "session") {
        if (
          !initial.approvedDeviceId ||
          !initial.approvedSessionId ||
          initial.approverPermissionVersion === null
        )
          return { status: "pending" };
        await lockSessionAuthority(
          tx,
          {
            userId: actor.id,
            role: "super_admin",
            deviceId: initial.approvedDeviceId,
            sessionId: initial.approvedSessionId,
            permissionVersion: initial.approverPermissionVersion,
          },
          locked,
          prelockedDevices,
        );
      } else if (initial.approvalMethod !== "owner_telegram")
        return { status: "pending" };
      const row = (
        await tx
          .select()
          .from(qrLogins)
          .where(eq(qrLogins.id, initial.id))
          .limit(1)
          .for("update")
      )[0];
      if (!row || row.claimedAt) return { status: "not_found" };
      const now = new Date();
      if (toDate(row.expiresAt).getTime() <= now.getTime())
        return { status: "expired" };
      if (
        !timingSafeEqual(row.claimSecretHash, claimSecretHash) ||
        row.status !== "approved" ||
        row.purpose !== OWNER_QR_PURPOSE ||
        row.targetUserId !== target.id ||
        row.grantedTo !== target.id ||
        row.approvedBy !== actor.id ||
        row.approvedAt === null ||
        row.approvalMethod !== initial.approvalMethod ||
        row.approvedSessionId !== initial.approvedSessionId ||
        row.approvedDeviceId !== initial.approvedDeviceId ||
        row.approverPermissionVersion !== initial.approverPermissionVersion ||
        row.targetPermissionVersion !== target.permissionVersion ||
        row.installationId !== initial.installationId ||
        row.devicePlatform !== initial.devicePlatform ||
        row.deviceLabel !== initial.deviceLabel ||
        row.deviceUserAgent !== initial.deviceUserAgent
      )
        return { status: "pending" };
      if (row.installationId && row.installationId !== meta.installationId)
        return { status: "pending", reason: "invalid_proof" };
      const reservedDevice = targetDevice
        ? prelockedDevices.get(targetDevice.id)
        : undefined;
      if (
        reservedDevice?.revokedAt &&
        (!Number.isFinite(Date.parse(reservedDevice.revokedAt)) ||
          Date.parse(reservedDevice.revokedAt) >= Date.parse(row.approvedAt))
      )
        return { status: "pending" };
      if (
        target.id !== ownerId ||
        target.role !== "super_admin" ||
        !recentTotp(row.totpVerifiedAt) ||
        !["session", "owner_telegram"].includes(row.approvalMethod ?? "") ||
        (row.identifier && row.identifier !== target.phone)
      )
        return { status: "pending" };
      if (row.claimMethod === "otp") {
        if (!otp) return { status: "pending", reason: "otp_required" };
        if (
          !row.otpExpiresAt ||
          toDate(row.otpExpiresAt).getTime() <= now.getTime() ||
          row.otpAttempts >= 3 ||
          !row.otpHash
        )
          return { status: "pending", reason: "otp_expired" };
        if (
          !timingSafeEqual(
            row.otpHash,
            await loginOtpHash(row.id, target.id, otp),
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
          return { status: "pending", reason: "invalid_proof" };
        }
      } else if (row.claimMethod !== "qr") return { status: "pending" };
      const claimedAt = toIso(new Date());
      const claim = await tx
        .update(qrLogins)
        .set({ claimedAt })
        .where(
          and(
            eq(qrLogins.id, row.id),
            eq(qrLogins.status, "approved"),
            isNull(qrLogins.claimedAt),
            gt(qrLogins.expiresAt, claimedAt),
            row.claimMethod === "otp"
              ? gt(qrLogins.otpExpiresAt, claimedAt)
              : undefined,
          ),
        );
      if (changedRows(claim) !== 1) return { status: "not_found" };
      const session = await createSessionForUser(
        tx,
        target.id,
        {
          label: row.deviceLabel,
          platform: row.devicePlatform,
          userAgent: row.deviceUserAgent ?? undefined,
          installationId: row.installationId ?? undefined,
        },
        {
          approvedAt: row.approvedAt,
          ...(row.purpose === "owner" && row.totpVerifiedAt
            ? { totpVerifiedAt: row.totpVerifiedAt }
            : {}),
        },
        {
          userId: target.id,
          installationId: row.installationId,
          device: reservedDevice,
        },
      );
      return { status: "ok", userId: target.id, session };
    });
  } catch (error) {
    if (error instanceof AuthorizationError) return { status: "pending" };
    throw error;
  }
}
