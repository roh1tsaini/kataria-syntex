import { and, eq, gt, isNull } from "drizzle-orm";
import { qrLogins } from "../db/schema";
import { type Database, changedRows } from "../lib/db";
import { generateOtpCode, sha256Hex, timingSafeEqual } from "../lib/token";
import { normalizePhone } from "../lib/phone";
import { lockSuperAdmin } from "./authority";
import { AuthorizationError } from "./errors";
import { loginOtpHash, normalizeQrCode } from "./qr-login";
import type { DeviceMeta } from "./session";

/** Only an already approved staff request can ask for optional SMS; neither a phone number nor its code independently grants access. */
export async function issueStaffCode(
  db: Database,
  code: string,
  claimSecret: string,
  meta: DeviceMeta,
) {
  const normalized = normalizeQrCode(code);
  if (!normalized || !meta.installationId) return null;
  const hash = await sha256Hex(claimSecret);
  const initial = (
    await db
      .select()
      .from(qrLogins)
      .where(eq(qrLogins.code, normalized))
      .limit(1)
  )[0];
  if (
    !initial ||
    !initial.approvedBy ||
    !initial.approvedDeviceId ||
    !initial.approvedSessionId ||
    initial.approverPermissionVersion === null ||
    !initial.targetUserId ||
    initial.purpose !== "staff" ||
    initial.status !== "approved" ||
    initial.claimedAt ||
    initial.installationId !== meta.installationId ||
    !timingSafeEqual(initial.claimSecretHash, hash)
  )
    return null;
  try {
    return await db.transaction(async (tx) => {
      const authority = await lockSuperAdmin(
        tx,
        {
          userId: initial.approvedBy ?? "",
          deviceId: initial.approvedDeviceId ?? "",
          sessionId: initial.approvedSessionId ?? "",
          role: "super_admin",
          permissionVersion: initial.approverPermissionVersion ?? 0,
        },
        initial.targetUserId ?? undefined,
      );
      const target = authority.users.get(initial.targetUserId ?? "");
      if (
        !target ||
        target.status !== "active" ||
        !["admin", "packer"].includes(target.role) ||
        !target.phone ||
        normalizePhone(target.phone) !== target.phone ||
        target.permissionVersion !== initial.targetPermissionVersion
      )
        return null;
      const row = (
        await tx
          .select()
          .from(qrLogins)
          .where(eq(qrLogins.id, initial.id))
          .limit(1)
          .for("update")
      )[0];
      const now = Date.now();
      if (
        !row ||
        row.status !== "approved" ||
        row.claimedAt ||
        row.purpose !== "staff" ||
        row.approvalMethod !== "session" ||
        row.approvedBy !== initial.approvedBy ||
        row.approvedSessionId !== initial.approvedSessionId ||
        row.approvedDeviceId !== initial.approvedDeviceId ||
        row.approverPermissionVersion !== authority.actor.permissionVersion ||
        row.targetUserId !== target.id ||
        row.targetPermissionVersion !== target.permissionVersion ||
        row.installationId !== meta.installationId ||
        !timingSafeEqual(row.claimSecretHash, hash) ||
        !(Date.parse(row.expiresAt) > now) ||
        (row.identifier && row.identifier !== target.phone) ||
        (row.otpSentAt && !(Date.parse(row.otpSentAt) <= now - 30_000))
      )
        return null;
      const otp = generateOtpCode();
      const at = new Date(now).toISOString();
      const updated = await tx
        .update(qrLogins)
        .set({
          claimMethod: "otp",
          otpHash: await loginOtpHash(row.id, target.id, otp),
          otpAttempts: 0,
          otpExpiresAt: new Date(
            Math.min(now + 300_000, Date.parse(row.expiresAt)),
          ).toISOString(),
          otpSentAt: at,
        })
        .where(
          and(
            eq(qrLogins.id, row.id),
            eq(qrLogins.status, "approved"),
            isNull(qrLogins.claimedAt),
            gt(qrLogins.expiresAt, at),
          ),
        );
      if (changedRows(updated) !== 1) return null;
      return { otp, phone: target.phone };
    });
  } catch (error) {
    if (error instanceof AuthorizationError) return null;
    throw error;
  }
}
