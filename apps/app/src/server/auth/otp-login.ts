import { and, asc, desc, eq, gt, isNull, lt } from "drizzle-orm";
import type {
  LoginClaimRequest,
  LoginStartRequest,
} from "@kataria-syntex/shared/auth";
import { devices, loginCodes, users } from "../db/schema";
import {
  changedRows,
  isDuplicateKey,
  type Database,
  type Transaction,
} from "../lib/db";
import { generateStaffOtpCode, sha256Hex, timingSafeEqual } from "../lib/token";
import { detectIdentifier } from "../lib/identifier";
import { configuredOwnerId, lockUsers, type LockedUser } from "./authority";
import { createSessionForUser, type DeviceMeta } from "./session";
import { AuthFlowError } from "./errors";
import {
  managementRead,
  recordManagementEvent,
  type ManagementActor,
} from "./management";
import { ownerSetupBudgetKey, ownerSetupCodeHash } from "./owner-setup";
import { requireUserId } from "./staff-inputs";

/**
 * Unified code login: one start and one claim flow for every active user.
 *
 * The server alone decides what an identifier is: a real active account, a
 * pending configured owner completing /setup, or an unknown/disabled
 * identifier that gets an indistinguishable generic challenge. Challenges
 * live in login_codes; eligible accounts get an 8-digit code stored only as a
 * hash. Delivery routing happens in the route: the configured owner's code
 * goes only to the owner's private chat, every other user's code goes to the
 * configured group when one is set, otherwise to the owner's private chat.
 */

const LOGIN_CODE_TTL_MS = 5 * 60_000;
const LOGIN_CODE_ATTEMPTS = 5;
const START_WINDOW_MS = 15 * 60_000;
const START_MAX_PER_WINDOW = 5;

type LoginKind = "owner" | "user" | "unknown";
type LoginProof = { requestId: string; claimSecret: string };

export type LoginDelivery =
  | { kind: "owner"; otp: string; expiresAt: string }
  | {
      kind: "user";
      name: string;
      otp: string;
      deviceLabel: string;
      expiresAt: string;
    };

export type StartLoginResult = {
  requestId: string;
  expiresAt: string;
  /** Set only when a code was minted for a real account; null for unknown identifiers. */
  notification: LoginDelivery | null;
};

export type ClaimLoginResult = {
  userId: string;
  name: string;
  newDevice: boolean;
  session: { token: string };
};

export type ActiveLoginCode = {
  requestId: string;
  userId: string;
  name: string;
  phone: string;
  deviceLabel: string;
  createdAt: string;
  expiresAt: string;
};

export type LoginCodesPage = {
  codes: ActiveLoginCode[];
  nextCursor: string | null;
};

/** The high-entropy claim secret is never stored, preventing offline guesses from SQL alone. */
function loginCodeHash(proof: LoginProof, otp: string): Promise<string> {
  return sha256Hex(
    JSON.stringify(["login-code", proof.requestId, proof.claimSecret, otp]),
  );
}

export async function startLogin(
  db: Database,
  input: LoginStartRequest,
  meta: DeviceMeta,
): Promise<StartLoginResult> {
  const identifier = detectIdentifier(input.identifier);
  if (!identifier || !meta.installationId)
    throw new AuthFlowError("invalid_identifier");
  // Two independent hashes, so they run together on this top-level request.
  const [identifierHash, claimSecretHash] = await Promise.all([
    sha256Hex(`${identifier.type}:${identifier.value}`),
    sha256Hex(input.claimSecret),
  ]);
  const column = identifier.type === "email" ? users.email : users.phone;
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
          status: users.status,
          authVersion: users.authVersion,
        })
        .from(users)
        .where(and(eq(users.id, lockedId), eq(column, identifier.value)))
        .limit(1)
        .for("update")
    )[0];
    // The server alone decides the kind. The configured owner is the only
    // account whose codes stay in the private chat; every other active account
    // uses the normal user route. Unknown, pending (other than the owner's
    // setup) and disabled identifiers get the generic path.
    const eligible = !!target && target.status === "active";
    const kind: LoginKind =
      eligible && target
        ? target.id === ownerId
          ? "owner"
          : "user"
        : "unknown";
    const setupOwner =
      !eligible &&
      !!target &&
      target.id === ownerId &&
      target.status === "pending"
        ? target
        : null;
    const existing = (
      await tx
        .select()
        .from(loginCodes)
        .where(eq(loginCodes.id, input.requestId))
        .limit(1)
        .for("update")
    )[0];
    if (existing) {
      // A repeated start never replaces a code, resets guesses, extends
      // expiry or sends a duplicate message.
      if (
        !timingSafeEqual(existing.claimSecretHash, claimSecretHash) ||
        !timingSafeEqual(existing.identifierHash, identifierHash) ||
        existing.installationId !== installationId
      )
        throw new AuthFlowError("invalid_code");
      if (
        existing.consumedAt ||
        existing.expiresAt <= nowIso ||
        existing.attempts >= LOGIN_CODE_ATTEMPTS
      )
        throw new AuthFlowError("invalid_code");
      return {
        requestId: existing.id,
        expiresAt: existing.expiresAt,
        notification: null,
      };
    }
    const budgetKey = await sha256Hex(
      eligible && target
        ? `user:${target.id}`
        : setupOwner
          ? `owner-setup:${setupOwner.id}`
          : `unknown:${identifierHash}`,
    );
    const recent = await tx
      .select({ id: loginCodes.id })
      .from(loginCodes)
      .where(
        and(
          eq(loginCodes.budgetKey, budgetKey),
          gt(
            loginCodes.createdAt,
            new Date(now - START_WINDOW_MS).toISOString(),
          ),
        ),
      )
      .limit(START_MAX_PER_WINDOW)
      .for("update");
    if (recent.length >= START_MAX_PER_WINDOW)
      throw new AuthFlowError("rate_limited", 429);
    // A code is minted and hashed for every kind, so the cryptographic work
    // is identical for known and unknown identifiers; only eligible active
    // accounts get a delivery notification.
    const otp = generateStaffOtpCode();
    const expiresAt = new Date(now + LOGIN_CODE_TTL_MS).toISOString();
    const bound = eligible || !!setupOwner;
    try {
      await tx.insert(loginCodes).values({
        id: input.requestId,
        userId: bound && target ? target.id : null,
        authVersion: bound && target ? target.authVersion : null,
        identifierHash,
        budgetKey,
        claimSecretHash,
        installationId,
        deviceLabel: meta.label.slice(0, 100),
        otpHash: await loginCodeHash(input, otp),
        attempts: 0,
        createdAt: nowIso,
        expiresAt,
      });
    } catch (error) {
      // The request id is chosen by the client, so a concurrent start can win
      // the row: report the clash in the same generic shape.
      if (isDuplicateKey(error)) throw new AuthFlowError("invalid_code");
      throw error;
    }
    if (kind === "owner" && target) {
      await recordManagementEvent(tx, {
        actorId: target.id,
        action: "owner.otp.issue",
        subjectId: target.id,
        at: nowIso,
      });
    }
    return {
      requestId: input.requestId,
      expiresAt,
      notification:
        eligible && target
          ? kind === "owner"
            ? { kind: "owner", otp, expiresAt }
            : {
                kind: "user",
                name: target.name,
                otp,
                deviceLabel: meta.label,
                expiresAt,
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
  const initial = (
    await db
      .select()
      .from(loginCodes)
      .where(eq(loginCodes.id, input.requestId))
      .limit(1)
  )[0];
  if (!initial) return null;
  const [claimSecretHash, otpHash] = await Promise.all([
    sha256Hex(input.claimSecret),
    loginCodeHash(input, input.code),
  ]);
  return db.transaction(async (tx) => {
    const target = initial.userId
      ? (await lockUsers(tx, [initial.userId])).get(initial.userId)
      : undefined;
    const row = (
      await tx
        .select()
        .from(loginCodes)
        .where(eq(loginCodes.id, input.requestId))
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
      !row.userId ||
      row.authVersion === null ||
      !target ||
      target.id !== row.userId ||
      target.authVersion !== row.authVersion
    )
      return null;
    // First-owner setup completion: the challenge is bound to the configured
    // owner while the account is still pending, and the claim verifies the
    // private /setup code instead of the challenge code.
    if (target.status === "pending") {
      if ((await configuredOwnerId(tx)) !== target.id) return null;
      return claimOwnerSetupChallenge(tx, input, meta, row, target, at);
    }
    if (target.status !== "active") return null;
    if (!timingSafeEqual(row.otpHash, otpHash)) {
      await tx
        .update(loginCodes)
        .set({ attempts: row.attempts + 1 })
        .where(
          and(
            eq(loginCodes.id, row.id),
            eq(loginCodes.attempts, row.attempts),
            isNull(loginCodes.consumedAt),
          ),
        );
      return null;
    }
    const consumed = await tx
      .update(loginCodes)
      .set({ consumedAt: at })
      .where(
        and(
          eq(loginCodes.id, row.id),
          isNull(loginCodes.consumedAt),
          gt(loginCodes.expiresAt, at),
          lt(loginCodes.attempts, LOGIN_CODE_ATTEMPTS),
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
      userId: target.id,
      name: target.name,
      newDevice: !existingDevice || !!existingDevice.revokedAt,
      session,
    };
  });
}

/**
 * First-owner setup completion. The invariant: a login_codes challenge bound
 * to the still-pending configured owner is claimable only with the 8-digit
 * code the private /setup command delivered, verified against the one live
 * setup row (`setup-code:<ownerId>`) via ownerSetupCodeHash. The code check,
 * the guess counter, the consumption compare-and-sets, the account activation
 * and the new session commit or roll back in one transaction that holds the
 * user, challenge and setup-row locks. Guesses count on the setup row, so
 * every challenge bound to the owner shares one 5-guess, 5-minute budget per
 * setup code; a repeated /setup retires the old row and mints a fresh budget.
 */
async function claimOwnerSetupChallenge(
  tx: Transaction,
  input: LoginClaimRequest,
  meta: DeviceMeta,
  row: typeof loginCodes.$inferSelect,
  target: LockedUser,
  at: string,
): Promise<ClaimLoginResult | null> {
  const setup = (
    await tx
      .select()
      .from(loginCodes)
      .where(
        and(
          eq(loginCodes.userId, target.id),
          eq(loginCodes.budgetKey, ownerSetupBudgetKey(target.id)),
          isNull(loginCodes.consumedAt),
        ),
      )
      .orderBy(desc(loginCodes.createdAt))
      .limit(1)
      .for("update")
  )[0];
  if (
    !setup ||
    setup.expiresAt <= at ||
    setup.attempts >= LOGIN_CODE_ATTEMPTS ||
    !setup.otpHash
  )
    return null;
  if (
    !timingSafeEqual(
      setup.otpHash,
      await ownerSetupCodeHash(setup.id, target.id, input.code),
    )
  ) {
    await tx
      .update(loginCodes)
      .set({ attempts: setup.attempts + 1 })
      .where(
        and(
          eq(loginCodes.id, setup.id),
          eq(loginCodes.attempts, setup.attempts),
          isNull(loginCodes.consumedAt),
        ),
      );
    return null;
  }
  const consumedSetup = await tx
    .update(loginCodes)
    .set({ consumedAt: at })
    .where(
      and(
        eq(loginCodes.id, setup.id),
        isNull(loginCodes.consumedAt),
        gt(loginCodes.expiresAt, at),
        lt(loginCodes.attempts, LOGIN_CODE_ATTEMPTS),
      ),
    );
  if (changedRows(consumedSetup) !== 1) return null;
  const consumedChallenge = await tx
    .update(loginCodes)
    .set({ consumedAt: at })
    .where(and(eq(loginCodes.id, row.id), isNull(loginCodes.consumedAt)));
  if (changedRows(consumedChallenge) !== 1) return null;
  const activated = await tx
    .update(users)
    .set({ status: "active", updatedAt: at })
    .where(
      and(
        eq(users.id, target.id),
        eq(users.status, "pending"),
        eq(users.authVersion, target.authVersion),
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
      { approvedAt: at },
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
    userId: target.id,
    name: target.name,
    newDevice: !existingDevice || !!existingDevice.revokedAt,
    session,
  };
}

/**
 * The owner-only list of live sign-in requests. Only rows still live and
 * matching the account's current authVersion are listed; the view carries
 * request metadata only, never a plaintext code.
 */
export async function listLoginCodes(
  db: Database,
  actor: ManagementActor,
  cursor?: string,
  options: { userId?: string; limit?: number } = {},
): Promise<LoginCodesPage> {
  const pageSize = options.limit ?? 50;
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50)
    throw new AuthFlowError("invalid_request");
  const userId =
    options.userId === undefined ? undefined : requireUserId(options.userId);
  return managementRead(db, actor, async (tx) => {
    const nowIso = new Date().toISOString();
    const rows = await tx
      .select({
        login: loginCodes,
        name: users.name,
        phone: users.phone,
      })
      .from(loginCodes)
      .innerJoin(users, eq(loginCodes.userId, users.id))
      .where(
        and(
          isNull(loginCodes.consumedAt),
          gt(loginCodes.expiresAt, nowIso),
          lt(loginCodes.attempts, LOGIN_CODE_ATTEMPTS),
          eq(users.status, "active"),
          eq(users.authVersion, loginCodes.authVersion),
          cursor ? gt(loginCodes.id, cursor) : undefined,
          userId ? eq(loginCodes.userId, userId) : undefined,
        ),
      )
      .orderBy(asc(loginCodes.id))
      .limit(pageSize + 1);
    const codes: ActiveLoginCode[] = [];
    for (const row of rows.slice(0, pageSize)) {
      if (!row.login.userId || row.login.expiresAt <= nowIso) continue;
      codes.push({
        requestId: row.login.id,
        userId: row.login.userId,
        name: row.name,
        phone: row.phone,
        deviceLabel: row.login.deviceLabel,
        createdAt: row.login.createdAt,
        expiresAt: row.login.expiresAt,
      });
    }
    return {
      codes,
      nextCursor:
        rows.length > pageSize ? (rows[pageSize - 1]?.login.id ?? null) : null,
    };
  });
}
