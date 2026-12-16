import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
} from "drizzle-orm";
import { devices, sessions, staffLogins, users } from "../db/schema";
import { changedRows, isDuplicateKey, type Database } from "../lib/db";
import { generateStaffOtpCode, sha256Hex, timingSafeEqual } from "../lib/token";
import { detectIdentifier } from "../lib/identifier";
import { configuredOwnerId, lockUsers } from "./authority";
import { createSessionForUser, type DeviceMeta } from "./session";
import { AuthFlowError } from "./errors";
import { openStaffCode, sealStaffCode } from "./staff-login-crypto";
import {
  managementMutation,
  managementRead,
  recordManagementEvents,
  type ManagementActor,
} from "./management";
import { staffResetAction } from "./staff";
import { requireStaffId } from "./staff-inputs";

const STAFF_CODE_TTL_MS = 5 * 60_000;
const STAFF_CODE_ATTEMPTS = 5;
type StaffLoginProof = { requestId: string; claimSecret: string };
type Start = StaffLoginProof & { identifier: string };

async function codeHash(proof: StaffLoginProof, otp: string) {
  // The high-entropy claim secret is never stored, preventing offline guesses from SQL alone.
  return sha256Hex(
    JSON.stringify(["staff-login", proof.requestId, proof.claimSecret, otp]),
  );
}

export async function startStaffLogin(
  db: Database,
  input: Start,
  meta: DeviceMeta,
  key: string | undefined,
) {
  const identifier = detectIdentifier(input.identifier);
  if (!identifier || !meta.installationId)
    throw new AuthFlowError("invalid_identifier");
  // Two independent hashes, so they run together on this top-level request.
  const [identifierHash, claimSecretHash] = await Promise.all([
    sha256Hex(`${identifier.type}:${identifier.value}`),
    sha256Hex(input.claimSecret),
  ]);
  const column =
    identifier.type === "email"
      ? users.email
      : identifier.type === "phone"
        ? users.phone
        : users.username;
  const candidate = (
    await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(column, identifier.value),
          eq(users.status, "active"),
          isNotNull(users.approvedBy),
          ne(users.role, "super_admin"),
        ),
      )
      .limit(1)
  )[0];
  const ownerId = await configuredOwnerId(db);
  if (!ownerId) throw new AuthFlowError("auth_not_ready", 503);
  const installationId = meta.installationId;
  return db.transaction(async (tx) => {
    // Keep a matching lookup for unknown identities without locking the owner's account.
    const lockedId = candidate?.id ?? `missing:${identifierHash.slice(0, 28)}`;
    const [target] = await tx
      .select({
        id: users.id,
        name: users.name,
        permissionVersion: users.permissionVersion,
      })
      .from(users)
      .where(
        and(
          eq(users.id, lockedId),
          eq(column, identifier.value),
          eq(users.status, "active"),
          isNotNull(users.approvedBy),
          ne(users.role, "super_admin"),
        ),
      )
      .limit(1)
      .for("update");
    const row = (
      await tx
        .select()
        .from(staffLogins)
        .where(eq(staffLogins.id, input.requestId))
        .limit(1)
        .for("update")
    )[0];
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    if (row) {
      if (
        !timingSafeEqual(row.claimSecretHash, claimSecretHash) ||
        !timingSafeEqual(row.identifierHash, identifierHash) ||
        row.installationId !== meta.installationId
      )
        throw new AuthFlowError("invalid_code");
      // A consumed, expired or guess-exhausted request is terminal, exactly as the claim
      // guard treats it. Repeating the start is rejected like a wrong secret, so eligibility
      // stays indistinguishable for real and unknown identifiers.
      if (
        row.consumedAt ||
        row.expiresAt <= nowIso ||
        row.attempts >= STAFF_CODE_ATTEMPTS
      )
        throw new AuthFlowError("invalid_code");
      // Repeated starts never replace a code, reset guesses, extend expiry or send duplicate messages.
      return {
        requestId: row.id,
        expiresAt: row.expiresAt,
        notification: null,
      };
    }
    const eligible = !!candidate && !!target;
    const budgetKey = await sha256Hex(
      eligible ? `staff:${target.id}` : `unknown:${identifierHash}`,
    );
    const recent = await tx
      .select({ id: staffLogins.id })
      .from(staffLogins)
      .where(
        and(
          eq(staffLogins.budgetKey, budgetKey),
          gt(staffLogins.createdAt, new Date(now - 15 * 60_000).toISOString()),
        ),
      )
      .limit(5)
      .for("update");
    if (recent.length >= 5) throw new AuthFlowError("rate_limited", 429);
    const otp = generateStaffOtpCode();
    const encrypted = await sealStaffCode(otp, input.requestId, key);
    const expiresAt = new Date(now + STAFF_CODE_TTL_MS).toISOString();
    try {
      await tx.insert(staffLogins).values({
        id: input.requestId,
        userId: eligible ? target.id : null,
        permissionVersion: eligible ? target.permissionVersion : null,
        identifierHash,
        budgetKey,
        claimSecretHash,
        installationId,
        deviceLabel: meta.label,
        otpHash: await codeHash(input, otp),
        encryptedOtp: eligible ? encrypted : null,
        createdAt: new Date(now).toISOString(),
        expiresAt,
      });
    } catch (error) {
      // The request id is chosen by the client, so a concurrent start can win the row:
      // report the clash in the same generic shape instead of an unhandled duplicate key.
      if (isDuplicateKey(error)) throw new AuthFlowError("invalid_code");
      throw error;
    }
    // Ineligible identifiers get an indistinguishable expiring challenge with no usable code or delivery.
    return {
      requestId: input.requestId,
      expiresAt,
      notification: eligible
        ? { name: target.name, otp, deviceLabel: meta.label }
        : null,
    };
  });
}

export async function claimStaffLogin(
  db: Database,
  input: StaffLoginProof & { otp: string },
  meta: DeviceMeta,
) {
  const initial = (
    await db
      .select()
      .from(staffLogins)
      .where(eq(staffLogins.id, input.requestId))
      .limit(1)
  )[0];
  if (!initial) return null;
  // Both hashes are independent, so they run together before the transaction.
  const [claimSecretHash, otpHash] = await Promise.all([
    sha256Hex(input.claimSecret),
    codeHash(input, input.otp),
  ]);
  return db.transaction(async (tx) => {
    const target = initial.userId
      ? (await lockUsers(tx, [initial.userId])).get(initial.userId)
      : undefined;
    const row = (
      await tx
        .select()
        .from(staffLogins)
        .where(eq(staffLogins.id, input.requestId))
        .limit(1)
        .for("update")
    )[0];
    const at = new Date().toISOString();
    if (
      !row ||
      !timingSafeEqual(row.claimSecretHash, claimSecretHash) ||
      row.installationId !== meta.installationId ||
      row.consumedAt ||
      row.expiresAt <= at ||
      row.attempts >= STAFF_CODE_ATTEMPTS ||
      !target ||
      target.id !== row.userId ||
      target.status !== "active" ||
      target.role === "super_admin" ||
      target.permissionVersion !== row.permissionVersion
    )
      return null;
    if (!timingSafeEqual(row.otpHash, otpHash)) {
      await tx
        .update(staffLogins)
        .set({
          attempts: row.attempts + 1,
          ...(row.attempts + 1 >= STAFF_CODE_ATTEMPTS
            ? { encryptedOtp: null }
            : {}),
        })
        .where(
          and(
            eq(staffLogins.id, row.id),
            eq(staffLogins.attempts, row.attempts),
            isNull(staffLogins.consumedAt),
          ),
        );
      return null;
    }
    const consumed = await tx
      .update(staffLogins)
      .set({ consumedAt: at, encryptedOtp: null })
      .where(
        and(
          eq(staffLogins.id, row.id),
          isNull(staffLogins.consumedAt),
          gt(staffLogins.expiresAt, at),
          lt(staffLogins.attempts, STAFF_CODE_ATTEMPTS),
        ),
      );
    if (changedRows(consumed) !== 1) return null;
    // Locking read: a concurrent claim for the same user and
    // installation serializes behind the users lock above and must see
    // the winner's device row instead of inserting a second one.
    const existingDevice = (
      await tx
        .select()
        .from(devices)
        .where(
          and(
            eq(devices.userId, target.id),
            eq(devices.installationId, row.installationId),
          ),
        )
        .limit(1)
        .for("update")
    )[0];
    let session: Awaited<ReturnType<typeof createSessionForUser>>;
    try {
      session = await createSessionForUser(
        tx,
        target.id,
        meta,
        {
          approvedAt: at,
        },
        {
          userId: target.id,
          installationId: row.installationId,
          device: existingDevice,
        },
      );
    } catch (error) {
      // A lost (user_id, installation_id) insert race reports the same
      // generic failure as a wrong code instead of an unhandled 500.
      if (isDuplicateKey(error)) return null;
      throw error;
    }
    return {
      userId: target.id,
      session,
      name: target.name,
      newDevice: !existingDevice || !!existingDevice.revokedAt,
    };
  });
}

export async function activeStaffCodes(
  db: Database,
  actor: ManagementActor,
  key: string | undefined,
  cursor?: string,
  options: { userId?: string; limit?: number } = {},
) {
  const pageSize = options.limit ?? 50;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50)
    throw new AuthFlowError("invalid_request");
  const userId =
    options.userId === undefined ? undefined : requireStaffId(options.userId);
  return managementRead(db, actor, async (tx, authority) => {
    const rows = await tx
      .select({
        login: staffLogins,
        name: users.name,
        username: users.username,
      })
      .from(staffLogins)
      .innerJoin(users, eq(staffLogins.userId, users.id))
      .where(
        and(
          isNull(staffLogins.consumedAt),
          gt(staffLogins.expiresAt, new Date().toISOString()),
          lt(staffLogins.attempts, STAFF_CODE_ATTEMPTS),
          eq(users.status, "active"),
          eq(users.permissionVersion, staffLogins.permissionVersion),
          isNotNull(staffLogins.encryptedOtp),
          cursor ? gt(staffLogins.id, cursor) : undefined,
          userId ? eq(staffLogins.userId, userId) : undefined,
        ),
      )
      .orderBy(asc(staffLogins.id))
      .limit(pageSize + 1);
    const codes = [];
    for (const row of rows.slice(0, pageSize)) {
      if (
        !row.login.encryptedOtp ||
        row.login.expiresAt <= new Date().toISOString()
      )
        continue;
      codes.push({
        requestId: row.login.id,
        userId: row.login.userId,
        name: row.name,
        username: row.username,
        deviceLabel: row.login.deviceLabel,
        expiresAt: row.login.expiresAt,
        code: await openStaffCode(row.login.encryptedOtp, row.login.id, key),
      });
    }
    if (codes.length > 0) {
      const revealedUsers = [
        ...new Set(
          codes.flatMap((entry) => (entry.userId ? [entry.userId] : [])),
        ),
      ];
      await recordManagementEvents(
        tx,
        revealedUsers.map((subjectId) => ({
          actorSource: authority.actorSource,
          actorId: authority.actorId,
          ownerUserId: authority.ownerUserId,
          action: "staff.codes.reveal",
          subjectId,
        })),
      );
    }
    return {
      codes,
      nextCursor:
        rows.length > pageSize ? (rows[pageSize - 1]?.login.id ?? null) : null,
    };
  });
}

export async function resetStaffAccess(
  db: Database,
  actor: ManagementActor,
  targetId: string,
) {
  const staffId = requireStaffId(targetId);
  return managementMutation(
    db,
    actor,
    staffResetAction(staffId),
    async (tx, authority) => {
      const target = authority.users.get(staffId);
      if (
        !target ||
        target.role === "super_admin" ||
        target.id === authority.ownerUserId
      )
        throw new AuthFlowError("not_found", 404);
      const at = new Date().toISOString();
      await tx
        .update(devices)
        .set({ revokedAt: at })
        .where(eq(devices.userId, staffId));
      await tx
        .update(sessions)
        .set({ revokedAt: at })
        .where(
          and(
            inArray(
              sessions.deviceId,
              tx
                .select({ id: devices.id })
                .from(devices)
                .where(eq(devices.userId, staffId)),
            ),
            isNull(sessions.revokedAt),
          ),
        );
      await tx
        .update(staffLogins)
        .set({ consumedAt: at, encryptedOtp: null })
        .where(
          and(eq(staffLogins.userId, staffId), isNull(staffLogins.consumedAt)),
        );
      if (target.permissionVersion >= 2_147_483_647)
        throw new AuthFlowError("auth_not_ready", 503);
      await tx
        .update(users)
        .set({
          permissionVersion: target.permissionVersion + 1,
          updatedAt: at,
        })
        .where(eq(users.id, staffId));
      return { result: { ok: true as const }, subjectId: staffId };
    },
    staffId,
  );
}
