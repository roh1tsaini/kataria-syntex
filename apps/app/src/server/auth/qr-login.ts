import { and, eq, gt, isNull } from "drizzle-orm";
import { parseUserRole } from "@kataria-syntex/shared/auth-core";
import type {
  QrLoginInfo,
  QrLoginInfoQuery,
  QrLoginPurpose,
} from "@kataria-syntex/shared/devices";
import { changedRows, type Db, type Database } from "../lib/db";
import { devices, qrLogins, users } from "../db/schema";
import {
  generateId,
  generateQrLoginCode,
  sha256Hex,
  timingSafeEqual,
} from "../lib/token";
import { toIso, toDate } from "../lib/datetime";
import { detectIdentifier, type Identifier } from "../lib/identifier";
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
  assertQrApprovalAllowed,
} from "./authority";
import { AuthorizationError } from "./permissions";
import { AuthFlowError } from "./errors";

const QR_TTL_SECONDS = 10 * 60;

/**
 * The request kinds this protocol serves. "owner_proof" rows belong to the
 * owner step-up proof flow and legacy setup purposes to the enrollment flow;
 * neither is approved or claimed here.
 */
type SignInPurpose = "self" | "owner" | "staff";
const SIGN_IN_PURPOSES: readonly SignInPurpose[] = ["self", "owner", "staff"];

function isSignInPurpose(purpose: string): purpose is SignInPurpose {
  return (SIGN_IN_PURPOSES as readonly string[]).includes(purpose);
}

type IdentifiedUser = Pick<
  typeof users.$inferSelect,
  "id" | "name" | "role" | "status" | "permissionVersion"
>;

/**
 * Resolve a stored identifier to its account. Usernames, emails and phones
 * each carry a unique index, so one column lookup decides.
 */
async function findUserByIdentifier(
  d: Db,
  ident: Identifier,
): Promise<IdentifiedUser | undefined> {
  const column =
    ident.type === "email"
      ? users.email
      : ident.type === "username"
        ? users.username
        : users.phone;
  return (
    await d
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        status: users.status,
        permissionVersion: users.permissionVersion,
      })
      .from(users)
      .where(eq(column, ident.value))
      .limit(1)
  )[0];
}

/**
 * The server assigns the request kind, never the client: no identifier means
 * an unbound request the approving session decides ("self"), a named super
 * admin account reads "owner", and any other named account reads "staff".
 * Approval re-resolves the identifier against locked rows, so a name that
 * matches no account can never be approved.
 */
async function derivePurpose(
  d: Db,
  ident: Identifier | null,
): Promise<QrLoginPurpose> {
  if (!ident) return "self";
  const user = await findUserByIdentifier(d, ident);
  return user && parseUserRole(user.role) === "super_admin" ? "owner" : "staff";
}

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
    purpose: await derivePurpose(d, ident),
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

/**
 * Private info for the approve screen: which device is asking, and whose
 * account a named request would open. Keyed by the request id the QR URL
 * carries or by the full code; never exposes the claim secret or the code.
 */
export async function qrLoginInfo(
  d: Db,
  query: QrLoginInfoQuery,
): Promise<QrLoginInfo> {
  const rows = await d
    .select()
    .from(qrLogins)
    .where(
      "id" in query
        ? eq(qrLogins.id, query.id)
        : eq(qrLogins.code, normalizeQrCode(query.code)),
    )
    .limit(1);
  const row = rows[0];
  if (
    !row ||
    row.claimedAt ||
    !isSignInPurpose(row.purpose) ||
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
  const details = {
    status: row.status as "pending" | "approved",
    targetName: null as string | null,
    deviceLabel: row.deviceLabel || null,
    purpose: row.purpose,
    requestedName: row.requestedName,
    identifier: row.identifier,
  };
  if (!row.identifier) return details;
  const ident = detectIdentifier(row.identifier);
  const user = ident ? await findUserByIdentifier(d, ident) : undefined;
  return { ...details, targetName: user?.name ?? null };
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
 * Hash a code stored on a qr_logins row. Shared with the owner step-up proof
 * flow, which keeps its proof codes on rows under the same request id.
 */
export function loginOtpHash(
  requestId: string,
  userId: string,
  code: string,
): Promise<string> {
  return sha256Hex(`qr-login:${requestId}:${userId}:${code}`);
}

/**
 * Approve a pending request. The target is resolved server-side from the
 * stored identifier, never from client-supplied ids: an unbound request
 * grants the approver's own account, a named request grants the named
 * account. assertQrApprovalAllowed applies the approval matrix: any active
 * user approves their own account, and the configured owner may additionally
 * approve a named staff account; everything else is rejected. User rows lock
 * before the qr_logins row, the order every auth transaction takes.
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
      if (
        !initial ||
        initial.claimedAt ||
        !isSignInPurpose(initial.purpose) ||
        initial.claimMethod !== "qr"
      )
        return { kind: "not_found" };
      if (toDate(initial.expiresAt).getTime() <= Date.now())
        return { kind: "expired" };
      if ("suffix" in ref && !suffixMatches(initial.code, ref.suffix))
        return { kind: "code_mismatch" };
      if (initial.status !== "pending") return { kind: "already_approved" };

      // Resolve the target before taking locks, so user rows always lock first.
      let targetId = auth.userId;
      if (initial.identifier) {
        const ident = detectIdentifier(initial.identifier);
        const named = ident ? await findUserByIdentifier(tx, ident) : undefined;
        if (!named) return { kind: "forbidden" };
        targetId = named.id;
      }

      const locked = await lockUsers(tx, [auth.userId, targetId]);
      const actor = locked.get(auth.userId);
      const target = locked.get(targetId);
      if (!actor || !target) return { kind: "forbidden" };
      // Rechecks the approver's session, device and permission version.
      await lockSessionAuthority(tx, auth, locked);
      if (
        !Number.isSafeInteger(target.permissionVersion) ||
        target.permissionVersion < 1
      )
        return { kind: "forbidden" };
      assertQrApprovalAllowed({
        approver: {
          userId: actor.id,
          role: actor.role,
          status: actor.status,
        },
        target: {
          userId: target.id,
          role: target.role,
          status: target.status,
        },
        configuredOwnerId: await configuredOwnerId(tx),
      });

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
      if (
        !row ||
        row.claimedAt ||
        !isSignInPurpose(row.purpose) ||
        row.claimMethod !== "qr"
      )
        return { kind: "not_found" };
      if (toDate(row.expiresAt).getTime() <= now.getTime())
        return { kind: "expired" };
      if (row.status !== "pending") return { kind: "already_approved" };
      if (row.identifier !== initial.identifier || row.code !== initial.code)
        return { kind: "not_found" };
      if ("suffix" in ref && !suffixMatches(row.code, ref.suffix))
        return { kind: "code_mismatch" };

      const updated = await tx
        .update(qrLogins)
        .set({
          status: "approved",
          grantedTo: target.id,
          targetUserId: target.id,
          targetPermissionVersion: target.permissionVersion,
          approvedBy: actor.id,
          approvedAt: toIso(now),
          approvedDeviceId: auth.deviceId,
          approvedSessionId: auth.sessionId,
          approverPermissionVersion: auth.permissionVersion,
          approvalMethod: "session",
          claimMethod: "qr",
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
        grantedTo: target.id,
        grantedName: target.name,
        grantedSelf: target.id === actor.id,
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
  | { status: "ok"; userId: string; session: { token: string } };

/**
 * Claim an approved request. This endpoint serves the QR sign-in protocol
 * only: rows outside it (other purposes, code-claim rows, approvals not
 * issued by a signed-in session) are never claimed here. The new session
 * always belongs to the target account fixed at approval, never to the
 * approver, and carries no step-up proof stamp.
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
  if (!isSignInPurpose(initial.purpose) || initial.claimMethod !== "qr")
    return { status: "not_found" };
  if (
    !claimSecretHash ||
    !timingSafeEqual(initial.claimSecretHash, claimSecretHash)
  )
    return { status: "pending", reason: "invalid_proof" };
  if (initial.installationId && initial.installationId !== meta.installationId)
    return { status: "pending", reason: "invalid_proof" };
  if (
    initial.status !== "approved" ||
    !initial.targetUserId ||
    !initial.approvedBy ||
    !initial.approvedAt
  )
    return { status: "pending" };
  if (
    initial.approvalMethod !== "session" ||
    !initial.approvedDeviceId ||
    !initial.approvedSessionId ||
    initial.approverPermissionVersion === null
  )
    return { status: "not_found" };
  const approverId = initial.approvedBy;
  const targetId = initial.targetUserId;
  const approvedDeviceId = initial.approvedDeviceId;
  const approvedSessionId = initial.approvedSessionId;
  const approverPermissionVersion = initial.approverPermissionVersion;
  try {
    return await d.transaction(async (tx) => {
      const locked = await lockUsers(tx, [approverId, targetId]);
      const actor = locked.get(approverId);
      const target = locked.get(targetId);
      if (!actor || !target) return { status: "pending" };
      if (
        !Number.isSafeInteger(target.permissionVersion) ||
        target.permissionVersion < 1 ||
        initial.targetPermissionVersion !== target.permissionVersion ||
        approverPermissionVersion !== actor.permissionVersion
      )
        return { status: "pending" };
      // The matrix runs again at claim: a role, a status or the configured
      // owner can change between approval and claim.
      assertQrApprovalAllowed({
        approver: {
          userId: actor.id,
          role: actor.role,
          status: actor.status,
        },
        target: {
          userId: target.id,
          role: target.role,
          status: target.status,
        },
        configuredOwnerId: await configuredOwnerId(tx),
      });
      const role = parseUserRole(actor.role);
      if (!role) return { status: "pending" };

      // Lock the target's requesting device (installation binding) and the
      // approver's device, then recheck the approving session is still live.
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
      const deviceRefs: { userId: string; deviceId: string }[] = [];
      if (targetDevice)
        deviceRefs.push({ userId: target.id, deviceId: targetDevice.id });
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
          role,
          permissionVersion: approverPermissionVersion,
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
        !isSignInPurpose(row.purpose) ||
        row.claimMethod !== "qr" ||
        row.approvalMethod !== "session" ||
        row.targetUserId !== target.id ||
        row.grantedTo !== target.id ||
        row.approvedBy !== actor.id ||
        row.approvedAt === null ||
        row.approvedSessionId !== approvedSessionId ||
        row.approvedDeviceId !== approvedDeviceId ||
        row.approverPermissionVersion !== approverPermissionVersion ||
        row.targetPermissionVersion !== target.permissionVersion ||
        row.installationId !== initial.installationId ||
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
          Date.parse(reservedDevice.revokedAt) >= Date.parse(row.approvedAt))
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
            eq(qrLogins.claimMethod, "qr"),
            isNull(qrLogins.claimedAt),
            gt(qrLogins.expiresAt, claimedAt),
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
        { approvedAt: row.approvedAt },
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
