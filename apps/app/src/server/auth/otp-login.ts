import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
} from "drizzle-orm";
import type {
  LoginClaimRequest,
  LoginStartRequest,
} from "@kataria-syntex/shared/auth";
import type {
  ActiveLoginCode,
  LoginCodesPage,
} from "@kataria-syntex/shared/staff-login";
import { devices, qrLogins, sessions, staffLogins, users } from "../db/schema";
import {
  changedRows,
  isDuplicateKey,
  type Database,
  type Transaction,
} from "../lib/db";
import {
  generateQrLoginCode,
  generateStaffOtpCode,
  sha256Hex,
  timingSafeEqual,
} from "../lib/token";
import { detectIdentifier } from "../lib/identifier";
import { configuredOwnerId, lockUsers, type LockedUser } from "./authority";
import { createSessionForUser, type DeviceMeta } from "./session";
import { AuthFlowError } from "./errors";
import { openLoginCode, sealLoginCode } from "./otp-crypto";
import { loginOtpHash } from "./qr-login";
import {
  managementMutation,
  managementRead,
  recordManagementEvent,
  recordManagementEvents,
  type ManagementActor,
} from "./management";
import { staffResetAction } from "./staff";
import { requireStaffId } from "./staff-inputs";

/**
 * Unified code login: one start and one claim flow for every role.
 *
 * The server alone decides what an identifier is: the configured owner, an
 * eligible staff account, or an unknown/disabled identifier that gets an
 * indistinguishable generic challenge. Staff challenges live in staff_logins
 * and their codes go to the staff group; owner challenges live in qr_logins
 * (purpose "owner", claimMethod "otp") and their codes go only to the
 * owner's private chat. Owner codes are never stored encrypted, never
 * listed, and never appear in an HTTP response, log or diagnostic.
 *
 * First-owner setup completion rides the same flow: while the configured
 * owner is still pending, a start for their mobile binds the staff_logins
 * challenge to that owner (no code is minted for delivery and the response
 * is identical to an unknown identifier), and the claim verifies the private
 * /setup code on the unclaimed owner_setup row (purpose "owner_setup"),
 * activating the owner in the same transaction.
 */

const LOGIN_CODE_TTL_MS = 5 * 60_000;
const LOGIN_CODE_ATTEMPTS = 5;
const START_WINDOW_MS = 15 * 60_000;
const START_MAX_PER_WINDOW = 5;

type LoginKind = "staff" | "owner" | "unknown";
type LoginProof = { requestId: string; claimSecret: string };

export type LoginDelivery =
  | { kind: "staff"; name: string; otp: string; deviceLabel: string }
  | { kind: "owner"; otp: string };

export type StartLoginResult = {
  requestId: string;
  expiresAt: string;
  /** Set only when a code was minted for a real account; null for unknown identifiers. */
  notification: LoginDelivery | null;
};

export type ClaimLoginResult = {
  kind: "staff" | "owner";
  userId: string;
  name: string;
  newDevice: boolean;
  session: { token: string };
};

/** Staff rows keep the historical hash scheme so in-flight codes still claim. */
function staffCodeHash(proof: LoginProof, otp: string) {
  // The high-entropy claim secret is never stored, preventing offline guesses from SQL alone.
  return sha256Hex(
    JSON.stringify(["staff-login", proof.requestId, proof.claimSecret, otp]),
  );
}

/** Owner rows bind the code to the claim secret the same way staff rows do. */
function ownerCodeHash(proof: LoginProof, otp: string) {
  return sha256Hex(
    JSON.stringify(["owner-login", proof.requestId, proof.claimSecret, otp]),
  );
}

export async function startLogin(
  db: Database,
  input: LoginStartRequest,
  meta: DeviceMeta,
  key: string | undefined,
): Promise<StartLoginResult> {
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
  // The plain read outside the transaction only discovers which row to lock;
  // the locking read inside decides eligibility, so known, unknown and
  // disabled identifiers all cost one indexed lookup.
  const candidate = (
    await db
      .select({ id: users.id })
      .from(users)
      .where(eq(column, identifier.value))
      .limit(1)
  )[0];
  const ownerId = await configuredOwnerId(db);
  if (!ownerId) throw new AuthFlowError("auth_not_ready", 503);
  const installationId = meta.installationId;
  return db.transaction(async (tx) => {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    // Keep a matching lookup for unknown identities without locking a real account.
    const lockedId = candidate?.id ?? `missing:${identifierHash.slice(0, 28)}`;
    const target = (
      await tx
        .select({
          id: users.id,
          name: users.name,
          role: users.role,
          status: users.status,
          permissionVersion: users.permissionVersion,
          approvedBy: users.approvedBy,
        })
        .from(users)
        .where(and(eq(users.id, lockedId), eq(column, identifier.value)))
        .limit(1)
        .for("update")
    )[0];
    // The server alone decides the kind. The configured owner gets the owner
    // flow only while active; any other super admin, any disabled or pending
    // account, and any unknown identifier get the generic path, so the
    // response never reveals existence or role. The configured owner's id
    // never takes the staff path, so an owner code can never reach the group.
    const kind: LoginKind =
      target && target.id === ownerId
        ? target.role === "super_admin" && target.status === "active"
          ? "owner"
          : "unknown"
        : target &&
            target.role !== "super_admin" &&
            target.status === "active" &&
            target.approvedBy
          ? "staff"
          : "unknown";
    // A request id is one global namespace across both challenge tables.
    const existingStaff = (
      await tx
        .select()
        .from(staffLogins)
        .where(eq(staffLogins.id, input.requestId))
        .limit(1)
        .for("update")
    )[0];
    const existingOwner = (
      await tx
        .select()
        .from(qrLogins)
        .where(eq(qrLogins.id, input.requestId))
        .limit(1)
        .for("update")
    )[0];
    if (existingStaff && existingOwner) throw new AuthFlowError("invalid_code");
    if (kind === "owner") {
      if (existingStaff) throw new AuthFlowError("invalid_code");
      if (existingOwner) {
        // A repeated start never replaces a code, resets guesses, extends
        // expiry or sends a duplicate message. A request id that collides
        // with any other qr_logins flow is refused as protocol confusion.
        if (
          existingOwner.purpose !== "owner" ||
          existingOwner.claimMethod !== "otp" ||
          existingOwner.approvalMethod !== "owner_otp" ||
          !timingSafeEqual(existingOwner.claimSecretHash, claimSecretHash) ||
          existingOwner.identifier !== identifier.value ||
          existingOwner.installationId !== installationId
        )
          throw new AuthFlowError("invalid_code");
        if (
          existingOwner.claimedAt ||
          existingOwner.expiresAt <= nowIso ||
          !existingOwner.otpExpiresAt ||
          existingOwner.otpExpiresAt <= nowIso ||
          existingOwner.otpAttempts >= LOGIN_CODE_ATTEMPTS
        )
          throw new AuthFlowError("invalid_code");
        return {
          requestId: existingOwner.id,
          expiresAt: existingOwner.expiresAt,
          notification: null,
        };
      }
    } else {
      if (existingOwner) throw new AuthFlowError("invalid_code");
      if (existingStaff) {
        if (
          !timingSafeEqual(existingStaff.claimSecretHash, claimSecretHash) ||
          !timingSafeEqual(existingStaff.identifierHash, identifierHash) ||
          existingStaff.installationId !== installationId
        )
          throw new AuthFlowError("invalid_code");
        // A consumed, expired or guess-exhausted request is terminal, exactly
        // as the claim guard treats it.
        if (
          existingStaff.consumedAt ||
          existingStaff.expiresAt <= nowIso ||
          existingStaff.attempts >= LOGIN_CODE_ATTEMPTS
        )
          throw new AuthFlowError("invalid_code");
        return {
          requestId: existingStaff.id,
          expiresAt: existingStaff.expiresAt,
          notification: null,
        };
      }
    }
    // One code and one sealed copy are produced for every kind, so the
    // cryptographic work is identical for staff, owner and unknown
    // identifiers; only eligible staff rows keep the encrypted copy for the
    // owner-only code view.
    const otp = generateStaffOtpCode();
    const sealed = await sealLoginCode(otp, input.requestId, key);
    const expiresAt = new Date(now + LOGIN_CODE_TTL_MS).toISOString();
    if (kind === "owner") {
      if (!target) throw new AuthFlowError("auth_not_ready", 503);
      // Per-owner issue budget over the rows this flow creates.
      const recent = await tx
        .select({ id: qrLogins.id })
        .from(qrLogins)
        .where(
          and(
            eq(qrLogins.purpose, "owner"),
            eq(qrLogins.claimMethod, "otp"),
            eq(qrLogins.approvalMethod, "owner_otp"),
            eq(qrLogins.targetUserId, target.id),
            gt(
              qrLogins.createdAt,
              new Date(now - START_WINDOW_MS).toISOString(),
            ),
          ),
        )
        .limit(START_MAX_PER_WINDOW)
        .for("update");
      if (recent.length >= START_MAX_PER_WINDOW)
        throw new AuthFlowError("rate_limited", 429);
      try {
        await tx.insert(qrLogins).values({
          id: input.requestId,
          code: generateQrLoginCode(),
          claimSecretHash,
          deviceLabel: meta.label.slice(0, 100),
          devicePlatform: meta.platform.slice(0, 10),
          installationId,
          deviceUserAgent: meta.userAgent?.slice(0, 500) ?? null,
          purpose: "owner",
          claimMethod: "otp",
          targetUserId: target.id,
          targetPermissionVersion: target.permissionVersion,
          status: "approved",
          identifier: identifier.value,
          grantedTo: target.id,
          approvedBy: target.id,
          approvedAt: nowIso,
          approverPermissionVersion: target.permissionVersion,
          approvalMethod: "owner_otp",
          otpHash: await ownerCodeHash(input, otp),
          otpAttempts: 0,
          otpExpiresAt: expiresAt,
          otpSentAt: nowIso,
          expiresAt,
          createdAt: nowIso,
        });
      } catch (error) {
        // The request id is chosen by the client, so a concurrent start can
        // win the row: report the clash in the same generic shape.
        if (isDuplicateKey(error)) throw new AuthFlowError("invalid_code");
        throw error;
      }
      await recordManagementEvent(tx, {
        actorSource: "session",
        actorId: target.id,
        ownerUserId: target.id,
        action: "owner.otp.issue",
        subjectId: input.requestId,
        at: nowIso,
      });
      return {
        requestId: input.requestId,
        expiresAt,
        notification: { kind: "owner", otp },
      };
    }
    // Staff and unknown identifiers share the staff_logins challenge table.
    const eligible = kind === "staff" && !!target;
    // First-owner setup completion: a start for the still-pending configured
    // owner binds the challenge to that owner so the claim can verify the
    // private /setup code on the owner_setup row. No code is minted for
    // delivery and the response stays identical to an unknown identifier, so
    // the start answer never reveals the account or its status.
    const setupOwner =
      !eligible &&
      !!target &&
      target.id === ownerId &&
      target.status === "pending"
        ? target
        : null;
    const bound = eligible || !!setupOwner;
    const budgetKey = await sha256Hex(
      eligible && target
        ? `staff:${target.id}`
        : setupOwner
          ? `owner-setup:${setupOwner.id}`
          : `unknown:${identifierHash}`,
    );
    const recent = await tx
      .select({ id: staffLogins.id })
      .from(staffLogins)
      .where(
        and(
          eq(staffLogins.budgetKey, budgetKey),
          gt(
            staffLogins.createdAt,
            new Date(now - START_WINDOW_MS).toISOString(),
          ),
        ),
      )
      .limit(START_MAX_PER_WINDOW)
      .for("update");
    if (recent.length >= START_MAX_PER_WINDOW)
      throw new AuthFlowError("rate_limited", 429);
    try {
      await tx.insert(staffLogins).values({
        id: input.requestId,
        userId: bound && target ? target.id : null,
        permissionVersion: bound && target ? target.permissionVersion : null,
        identifierHash,
        budgetKey,
        claimSecretHash,
        installationId,
        deviceLabel: meta.label,
        otpHash: await staffCodeHash(input, otp),
        encryptedOtp: eligible ? sealed : null,
        createdAt: nowIso,
        expiresAt,
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw new AuthFlowError("invalid_code");
      throw error;
    }
    // Ineligible identifiers get an indistinguishable expiring challenge with
    // no usable code or delivery.
    return {
      requestId: input.requestId,
      expiresAt,
      notification:
        eligible && target
          ? {
              kind: "staff",
              name: target.name,
              otp,
              deviceLabel: meta.label,
            }
          : null,
    };
  });
}

export async function claimLogin(
  db: Database,
  input: LoginClaimRequest,
  meta: DeviceMeta,
): Promise<ClaimLoginResult | null> {
  // Both challenge tables share the request id namespace; an id present in
  // both is refused as ambiguous instead of guessed at.
  const [staffRows, ownerRows] = await Promise.all([
    db
      .select()
      .from(staffLogins)
      .where(eq(staffLogins.id, input.requestId))
      .limit(1),
    db.select().from(qrLogins).where(eq(qrLogins.id, input.requestId)).limit(1),
  ]);
  const initialStaff = staffRows[0];
  const initialOwner = ownerRows[0];
  if (!initialStaff && !initialOwner) return null;
  const claimSecretHash = await sha256Hex(input.claimSecret);
  if (initialStaff) {
    if (initialOwner) return null;
    return claimStaffChallenge(db, input, meta, initialStaff, claimSecretHash);
  }
  if (!initialOwner) return null;
  return claimOwnerChallenge(db, input, meta, initialOwner, claimSecretHash);
}

async function claimStaffChallenge(
  db: Database,
  input: LoginClaimRequest,
  meta: DeviceMeta,
  initial: typeof staffLogins.$inferSelect,
  claimSecretHash: string,
): Promise<ClaimLoginResult | null> {
  const otpHash = await staffCodeHash(input, input.code);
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
      row.attempts >= LOGIN_CODE_ATTEMPTS ||
      !target ||
      target.id !== row.userId ||
      target.permissionVersion !== row.permissionVersion
    )
      return null;
    // First-owner setup completion: the challenge is bound to the configured
    // owner while the account is still pending, and the claim verifies the
    // private /setup code instead of a staff code. Any other pending account
    // is refused exactly like an unknown identifier.
    if (target.status === "pending") {
      if ((await configuredOwnerId(tx)) !== target.id) return null;
      return claimOwnerSetupChallenge(tx, input, meta, row, target, at);
    }
    if (target.status !== "active" || target.role === "super_admin")
      return null;
    if (!timingSafeEqual(row.otpHash, otpHash)) {
      await tx
        .update(staffLogins)
        .set({
          attempts: row.attempts + 1,
          ...(row.attempts + 1 >= LOGIN_CODE_ATTEMPTS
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
          lt(staffLogins.attempts, LOGIN_CODE_ATTEMPTS),
        ),
      );
    if (changedRows(consumed) !== 1) return null;
    // Locking read: a concurrent claim for the same user and installation
    // serializes behind the users lock above and must see the winner's device
    // row instead of inserting a second one.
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
        { approvedAt: at },
        {
          userId: target.id,
          installationId: row.installationId,
          device: existingDevice,
        },
      );
    } catch (error) {
      // A lost (user_id, installation_id) insert race reports the same generic
      // failure as a wrong code instead of an unhandled 500.
      if (isDuplicateKey(error)) return null;
      throw error;
    }
    return {
      kind: "staff",
      userId: target.id,
      name: target.name,
      newDevice: !existingDevice || !!existingDevice.revokedAt,
      session,
    };
  });
}

/**
 * First-owner setup completion. The invariant: a staff_logins challenge bound
 * to the still-pending configured owner is claimable only with the 8-digit
 * code the private /setup command delivered, verified against the one
 * unclaimed owner_setup row via loginOtpHash. The code check, the guess
 * counter, the consumption compare-and-sets, the account activation (role
 * super_admin, status active, self-approved, permission version bumped) and
 * the new session's ownerProofVerifiedAt stamp commit or roll back in one
 * transaction that holds the user, challenge and setup-row locks. Guesses
 * count on the owner_setup row, so every challenge bound to the owner shares
 * one 5-guess, 5-minute budget per setup code; a repeated /setup retires the
 * old row and mints a fresh budget. Returns null on any failure so the route
 * answers a generic invalid code.
 */
async function claimOwnerSetupChallenge(
  tx: Transaction,
  input: LoginClaimRequest,
  meta: DeviceMeta,
  row: typeof staffLogins.$inferSelect,
  target: LockedUser,
  at: string,
): Promise<ClaimLoginResult | null> {
  const setup = (
    await tx
      .select()
      .from(qrLogins)
      .where(
        and(
          eq(qrLogins.purpose, "owner_setup"),
          eq(qrLogins.targetUserId, target.id),
          isNull(qrLogins.claimedAt),
        ),
      )
      .orderBy(desc(qrLogins.createdAt))
      .limit(1)
      .for("update")
  )[0];
  if (
    !setup ||
    setup.status !== "pending" ||
    setup.claimMethod !== "otp" ||
    setup.identifier !== target.phone ||
    !setup.otpHash ||
    !setup.otpExpiresAt ||
    setup.otpExpiresAt <= at ||
    setup.expiresAt <= at ||
    setup.otpAttempts >= LOGIN_CODE_ATTEMPTS
  )
    return null;
  if (
    !timingSafeEqual(
      setup.otpHash,
      await loginOtpHash(setup.id, target.id, input.code),
    )
  ) {
    await tx
      .update(qrLogins)
      .set({ otpAttempts: setup.otpAttempts + 1 })
      .where(
        and(
          eq(qrLogins.id, setup.id),
          eq(qrLogins.otpAttempts, setup.otpAttempts),
          isNull(qrLogins.claimedAt),
        ),
      );
    return null;
  }
  // Consume the setup code and the challenge, then activate the owner, each
  // as a compare-and-set inside this one transaction.
  const consumedSetup = await tx
    .update(qrLogins)
    .set({ claimedAt: at, status: "claimed", totpVerifiedAt: at })
    .where(
      and(
        eq(qrLogins.id, setup.id),
        eq(qrLogins.status, "pending"),
        isNull(qrLogins.claimedAt),
        gt(qrLogins.otpExpiresAt, at),
        lt(qrLogins.otpAttempts, LOGIN_CODE_ATTEMPTS),
      ),
    );
  if (changedRows(consumedSetup) !== 1) return null;
  const consumedChallenge = await tx
    .update(staffLogins)
    .set({ consumedAt: at, encryptedOtp: null })
    .where(and(eq(staffLogins.id, row.id), isNull(staffLogins.consumedAt)));
  if (changedRows(consumedChallenge) !== 1) return null;
  const activated = await tx
    .update(users)
    .set({
      role: "super_admin",
      status: "active",
      approvedBy: target.id,
      approvedAt: at,
      permissionVersion: target.permissionVersion + 1,
      updatedAt: at,
    })
    .where(
      and(
        eq(users.id, target.id),
        eq(users.status, "pending"),
        eq(users.permissionVersion, target.permissionVersion),
      ),
    );
  if (changedRows(activated) !== 1) return null;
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
        // The setup code reached only the owner's private chat, so a completed
        // setup also counts as a fresh step-up proof on the new session.
        ownerProofVerifiedAt: at,
      },
      {
        userId: target.id,
        installationId: row.installationId,
        device: existingDevice,
      },
    );
  } catch (error) {
    if (isDuplicateKey(error)) return null;
    throw error;
  }
  return {
    kind: "owner",
    userId: target.id,
    name: target.name,
    newDevice: !existingDevice || !!existingDevice.revokedAt,
    session,
  };
}

async function claimOwnerChallenge(
  db: Database,
  input: LoginClaimRequest,
  meta: DeviceMeta,
  initial: typeof qrLogins.$inferSelect,
  claimSecretHash: string,
): Promise<ClaimLoginResult | null> {
  // Protocol confusion guard: only unified owner sign-in rows are claimable
  // here. QR-approval rows and owner proof rows are never claimed by a code
  // through this path, and a QR row is never claimed without its OTP.
  if (
    initial.purpose !== "owner" ||
    initial.claimMethod !== "otp" ||
    initial.approvalMethod !== "owner_otp" ||
    initial.status !== "approved" ||
    !initial.targetUserId ||
    initial.approvedBy !== initial.targetUserId ||
    !initial.installationId ||
    !initial.otpHash
  )
    return null;
  const ownerId = initial.targetUserId;
  const otpHash = await ownerCodeHash(input, input.code);
  return db.transaction(async (tx) => {
    const target = (await lockUsers(tx, [ownerId])).get(ownerId);
    const row = (
      await tx
        .select()
        .from(qrLogins)
        .where(eq(qrLogins.id, input.requestId))
        .limit(1)
        .for("update")
    )[0];
    const at = new Date().toISOString();
    if (
      !row ||
      row.purpose !== "owner" ||
      row.claimMethod !== "otp" ||
      row.approvalMethod !== "owner_otp" ||
      row.status !== "approved" ||
      row.claimedAt ||
      row.targetUserId !== ownerId ||
      row.approvedBy !== ownerId ||
      row.grantedTo !== ownerId ||
      !row.installationId ||
      row.installationId !== meta.installationId ||
      !timingSafeEqual(row.claimSecretHash, claimSecretHash) ||
      row.expiresAt <= at ||
      !row.otpExpiresAt ||
      row.otpExpiresAt <= at ||
      row.otpAttempts >= LOGIN_CODE_ATTEMPTS ||
      !row.otpHash ||
      !target ||
      target.id !== ownerId ||
      target.role !== "super_admin" ||
      target.status !== "active" ||
      target.permissionVersion !== row.targetPermissionVersion ||
      (await configuredOwnerId(tx)) !== ownerId
    )
      return null;
    if (!timingSafeEqual(row.otpHash, otpHash)) {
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
    // Consume the code and stamp the proof in one compare-and-set.
    const consumed = await tx
      .update(qrLogins)
      .set({ claimedAt: at, status: "claimed", totpVerifiedAt: at })
      .where(
        and(
          eq(qrLogins.id, row.id),
          eq(qrLogins.status, "approved"),
          isNull(qrLogins.claimedAt),
          gt(qrLogins.expiresAt, at),
          gt(qrLogins.otpExpiresAt, at),
          lt(qrLogins.otpAttempts, LOGIN_CODE_ATTEMPTS),
        ),
      );
    if (changedRows(consumed) !== 1) return null;
    const existingDevice = (
      await tx
        .select()
        .from(devices)
        .where(
          and(
            eq(devices.userId, ownerId),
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
        ownerId,
        meta,
        {
          approvedAt: at,
          // The code reached only the owner's private chat, so a completed
          // owner sign-in also counts as a fresh step-up proof.
          ownerProofVerifiedAt: at,
        },
        {
          userId: ownerId,
          installationId: row.installationId,
          device: existingDevice,
        },
      );
    } catch (error) {
      if (isDuplicateKey(error)) return null;
      throw error;
    }
    return {
      kind: "owner",
      userId: ownerId,
      name: target.name,
      newDevice: !existingDevice || !!existingDevice.revokedAt,
      session,
    };
  });
}

/**
 * The owner-only list of live staff sign-in codes. Owner codes are never
 * listed: they are delivered privately and stored only as a hash.
 */
export async function listLoginCodes(
  db: Database,
  actor: ManagementActor,
  key: string | undefined,
  cursor?: string,
  options: { userId?: string; limit?: number } = {},
): Promise<LoginCodesPage> {
  const pageSize = options.limit ?? 50;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50)
    throw new AuthFlowError("invalid_request");
  const userId =
    options.userId === undefined ? undefined : requireStaffId(options.userId);
  return managementRead(db, actor, async (tx, authority) => {
    const nowIso = new Date().toISOString();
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
          gt(staffLogins.expiresAt, nowIso),
          lt(staffLogins.attempts, LOGIN_CODE_ATTEMPTS),
          eq(users.status, "active"),
          ne(users.role, "super_admin"),
          eq(users.permissionVersion, staffLogins.permissionVersion),
          isNotNull(staffLogins.encryptedOtp),
          cursor ? gt(staffLogins.id, cursor) : undefined,
          userId ? eq(staffLogins.userId, userId) : undefined,
        ),
      )
      .orderBy(asc(staffLogins.id))
      .limit(pageSize + 1);
    const codes: ActiveLoginCode[] = [];
    for (const row of rows.slice(0, pageSize)) {
      if (
        !row.login.encryptedOtp ||
        !row.login.userId ||
        row.login.expiresAt <= nowIso
      )
        continue;
      codes.push({
        requestId: row.login.id,
        userId: row.login.userId,
        name: row.name,
        username: row.username,
        deviceLabel: row.login.deviceLabel,
        expiresAt: row.login.expiresAt,
        code: await openLoginCode(row.login.encryptedOtp, row.login.id, key),
      });
    }
    if (codes.length > 0) {
      const revealedUsers = [...new Set(codes.map((entry) => entry.userId))];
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

/** @deprecated Use `listLoginCodes`. Kept while Wave 2 call sites migrate. */
export const activeStaffCodes = listLoginCodes;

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
