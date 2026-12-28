import { and, eq, gt, isNull } from "drizzle-orm";
import type {
  QrLoginInfo,
  QrLoginInfoQuery,
} from "@kataria-syntex/shared/devices";
import { parseUserRole } from "@kataria-syntex/shared/access";
import { changedRows, type Db, type Database } from "../lib/db";
import type { NoticePerson } from "../lib/delivery/index";
import { devices, qrLogins } from "../db/schema";
import { generateId, generateQrLoginCode, timingSafeEqual } from "../lib/token";
import { toIso, toDate } from "../lib/datetime";
import {
  createSessionForUser,
  type DeviceMeta,
  type AuthContext,
} from "./session";
import { lockDevices, lockSessionAuthority, lockUsers } from "./authority";
import { AuthorizationError, AuthFlowError } from "./errors";

const QR_TTL_SECONDS = 10 * 60;

export async function createQrLogin(
  d: Db,
  claimSecretHash: string,
  meta: DeviceMeta,
): Promise<{ id: string; code: string; expiresAt: Date }> {
  if (
    !/^[a-f0-9]{64}$/.test(claimSecretHash) ||
    !["web", "desktop", "android"].includes(meta.platform) ||
    !meta.installationId ||
    !/^[A-Za-z0-9_-]{16,64}$/.test(meta.installationId)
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
    devicePlatform: meta.platform.slice(0, 10),
    installationId: meta.installationId,
    deviceUserAgent: meta.userAgent?.slice(0, 500) ?? null,
    status: "pending",
    expiresAt: toIso(expiresAt),
    createdAt: nowIso,
  });
  return { id, code, expiresAt };
}

const notFoundInfo = (): QrLoginInfo => ({
  id: null,
  status: "not_found",
  deviceLabel: null,
  platform: null,
  expiresAt: null,
  accountName: null,
});

/**
 * Private info for the approve screen: which device is asking. Self-only QR
 * sign-in grants the approving session's own account, so accountName is the
 * signed-in user's name. Keyed by the request id the QR URL carries or by the
 * full code; never exposes the claim secret or the code.
 */
export async function qrLoginInfo(
  d: Db,
  query: QrLoginInfoQuery,
  accountName: string | null,
): Promise<QrLoginInfo> {
  let where;
  if ("id" in query) where = eq(qrLogins.id, query.id);
  else {
    const code = normalizeQrCode(query.code);
    if (!code) return notFoundInfo();
    where = eq(qrLogins.code, code);
  }
  const row = (await d.select().from(qrLogins).where(where).limit(1))[0];
  if (
    !row ||
    row.claimedAt ||
    (row.status !== "pending" && row.status !== "approved")
  )
    return notFoundInfo();
  const base = {
    id: row.id,
    deviceLabel: row.deviceLabel || null,
    platform: row.devicePlatform || null,
    expiresAt: row.expiresAt,
    accountName,
  };
  if (
    !Number.isFinite(Date.parse(row.expiresAt)) ||
    Date.parse(row.expiresAt) <= Date.now()
  )
    return { ...base, status: "expired" };
  return { ...base, status: row.status };
}

type QrApproveResult =
  | {
      kind: "ok";
      grantedTo: string;
      grantedName: string | null;
      grantedSelf: boolean;
    }
  | { kind: "expired" }
  | { kind: "not_found" }
  | { kind: "forbidden" }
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

/**
 * Approve a pending self-only request. The approver is always the signed-in
 * session and the request grants that same account; there is no named or
 * cross-account approval. User rows lock before the qr_logins row, the order
 * every auth transaction takes.
 */
export async function approveQrLogin(
  d: Database,
  ref: QrApproveRef,
  auth: AuthContext,
): Promise<QrApproveResult> {
  try {
    return await d.transaction(async (tx) => {
      const initial = (
        await tx
          .select()
          .from(qrLogins)
          .where(
            "id" in ref
              ? eq(qrLogins.id, ref.id)
              : eq(qrLogins.code, normalizeQrCode(ref.code)),
          )
          .limit(1)
      )[0];
      if (!initial || initial.claimedAt) return { kind: "not_found" };
      if (toDate(initial.expiresAt).getTime() <= Date.now())
        return { kind: "expired" };
      if ("suffix" in ref && !suffixMatches(initial.code, ref.suffix))
        return { kind: "code_mismatch" };
      if (initial.status !== "pending") return { kind: "already_approved" };

      const locked = await lockUsers(tx, [auth.userId]);
      const actor = locked.get(auth.userId);
      if (!actor) return { kind: "forbidden" };
      // Rechecks the approver's session, device and auth version.
      await lockSessionAuthority(tx, auth, locked);

      // Re-read under the row lock and re-verify everything before the update.
      const row = (
        await tx
          .select()
          .from(qrLogins)
          .where(eq(qrLogins.id, initial.id))
          .limit(1)
          .for("update")
      )[0];
      const now = new Date();
      if (!row || row.claimedAt) return { kind: "not_found" };
      if (toDate(row.expiresAt).getTime() <= now.getTime())
        return { kind: "expired" };
      if (row.status !== "pending") return { kind: "already_approved" };
      if (row.code !== initial.code) return { kind: "not_found" };
      if ("suffix" in ref && !suffixMatches(row.code, ref.suffix))
        return { kind: "code_mismatch" };

      const updated = await tx
        .update(qrLogins)
        .set({
          status: "approved",
          approvedBy: actor.id,
          approvedAt: toIso(now),
          approvedDeviceId: auth.deviceId,
          approvedSessionId: auth.sessionId,
          approverAuthVersion: auth.authVersion,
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
      return {
        kind: "ok",
        grantedTo: actor.id,
        grantedName: actor.name,
        grantedSelf: true,
      };
    });
  } catch (error) {
    if (error instanceof AuthorizationError) return { kind: "forbidden" };
    throw error;
  }
}

type QrClaimResult =
  | { status: "pending"; reason?: "invalid_proof" }
  | { status: "expired" }
  | { status: "not_found" }
  | {
      status: "ok";
      userId: string;
      person: NoticePerson;
      deviceLabel: string;
      newDevice: boolean;
      session: { token: string };
    };

/**
 * Claim an approved self-only request. The new session always belongs to the
 * approver who approved the request; an approval issued before the approver's
 * authVersion changed or their device/session was revoked is refused.
 */
export async function claimQrLogin(
  d: Database,
  code: string,
  claimSecretHash: string | null,
  meta: DeviceMeta,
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
  if (
    initial.status !== "approved" ||
    !initial.approvedBy ||
    !initial.approvedAt
  )
    return { status: "pending" };
  const approverId = initial.approvedBy;
  const approvedAt = initial.approvedAt;
  const approvedDeviceId = initial.approvedDeviceId;
  const approvedSessionId = initial.approvedSessionId;
  const approverAuthVersion = initial.approverAuthVersion;
  const installationId = initial.installationId;
  if (!approvedDeviceId || !approvedSessionId || approverAuthVersion === null)
    return { status: "not_found" };
  try {
    return await d.transaction(async (tx) => {
      const locked = await lockUsers(tx, [approverId]);
      const actor = locked.get(approverId);
      if (!actor || actor.status !== "active") return { status: "pending" };
      if (actor.authVersion !== approverAuthVersion)
        return { status: "pending" };

      // Lock the waiting device's existing installation row (if any) and the
      // approver's device, then recheck the approving session is still live.
      const targetDevice = installationId
        ? (
            await tx
              .select({ id: devices.id })
              .from(devices)
              .where(
                and(
                  eq(devices.userId, actor.id),
                  eq(devices.installationId, installationId),
                ),
              )
              .limit(1)
          )[0]
        : undefined;
      const deviceRefs: { userId: string; deviceId: string }[] = [];
      if (targetDevice)
        deviceRefs.push({ userId: actor.id, deviceId: targetDevice.id });
      deviceRefs.push({ userId: actor.id, deviceId: approvedDeviceId });
      const prelockedDevices = await lockDevices(tx, deviceRefs);
      if (targetDevice && !prelockedDevices.has(targetDevice.id))
        return { status: "pending" };
      await lockSessionAuthority(
        tx,
        {
          userId: actor.id,
          deviceId: approvedDeviceId,
          sessionId: approvedSessionId,
          authVersion: approverAuthVersion,
        },
        locked,
        prelockedDevices,
      );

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
        !claimSecretHash ||
        !timingSafeEqual(row.claimSecretHash, claimSecretHash) ||
        row.status !== "approved" ||
        row.approvedBy !== actor.id ||
        row.approvedAt === null ||
        row.approvedSessionId !== approvedSessionId ||
        row.approvedDeviceId !== approvedDeviceId ||
        row.approverAuthVersion !== approverAuthVersion ||
        row.installationId !== installationId ||
        row.devicePlatform !== initial.devicePlatform ||
        row.deviceLabel !== initial.deviceLabel ||
        row.deviceUserAgent !== initial.deviceUserAgent
      )
        return { status: "pending" };
      if (row.installationId && row.installationId !== meta.installationId)
        return { status: "pending", reason: "invalid_proof" };

      // A device revoked after the approval invalidates it; an older
      // revocation is superseded by the approval, and createSessionForUser
      // renews the installation.
      const reservedDevice = targetDevice
        ? prelockedDevices.get(targetDevice.id)
        : undefined;
      if (
        reservedDevice?.revokedAt &&
        (!Number.isFinite(Date.parse(reservedDevice.revokedAt)) ||
          Date.parse(reservedDevice.revokedAt) >= Date.parse(approvedAt))
      )
        return { status: "pending" };

      const claimedAt = toIso(now);
      const claim = await tx
        .update(qrLogins)
        .set({ claimedAt })
        .where(
          and(
            eq(qrLogins.id, row.id),
            eq(qrLogins.status, "approved"),
            isNull(qrLogins.claimedAt),
            gt(qrLogins.expiresAt, claimedAt),
          ),
        );
      if (changedRows(claim) !== 1) return { status: "not_found" };
      const session = await createSessionForUser(
        tx,
        actor.id,
        {
          label: row.deviceLabel,
          platform: row.devicePlatform,
          userAgent: row.deviceUserAgent ?? undefined,
          installationId: row.installationId ?? undefined,
        },
        { approvedAt },
        {
          userId: actor.id,
          installationId: row.installationId,
          device: reservedDevice,
        },
      );
      return {
        status: "ok",
        userId: actor.id,
        person: {
          name: actor.name,
          role: parseUserRole(actor.role) ?? "staff",
          phone: actor.phone,
        },
        deviceLabel: row.deviceLabel,
        newDevice: !reservedDevice || !!reservedDevice.revokedAt,
        session,
      };
    });
  } catch (error) {
    if (error instanceof AuthorizationError) return { status: "pending" };
    throw error;
  }
}
