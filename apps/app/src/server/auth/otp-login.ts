/**
 * Unified code login: one start and one claim flow for every account.
 *
 * The server alone decides what an identifier is: an active account, the
 * developer still waiting for /setup, or an unknown or blocked identifier.
 * All three get the same generic challenge and do the same work. Challenges
 * live in login_codes. A requested code is delivered by the route; a created
 * code (sign-in-code.ts) is accepted on any challenge of the same person.
 */
import { and, asc, desc, eq, gt, isNull, lt, ne } from "drizzle-orm";
import type {
  LoginClaimRequest,
  LoginStartRequest,
} from "@kataria-syntex/shared/auth";
import { parseUserRole, type UserRole } from "@kataria-syntex/shared/access";
import { devices, loginCodes, users } from "../db/schema";
import {
  changedRows,
  isDuplicateKey,
  type Database,
  type Db,
  type Transaction,
} from "../lib/db";
import type { Notice, NoticePerson } from "../lib/delivery/index";
import { generateLoginCode, sha256Hex, timingSafeEqual } from "../lib/token";
import { detectIdentifier } from "../lib/identifier";
import { lockUsers } from "./authority";
import { createSessionForUser, type DeviceMeta } from "./session";
import { AuthFlowError } from "./errors";
import {
  CREATED_CODE_ATTEMPTS,
  createdCodeBudgetKey,
  createdCodeHash,
} from "./sign-in-code";

const LOGIN_CODE_TTL_MS = 5 * 60_000;
const LOGIN_CODE_ATTEMPTS = 5;
const START_WINDOW_MS = 15 * 60_000;
/** Code messages per person in one window. Later requests are accepted but send nothing. */
const START_MAX_PER_WINDOW = 5;

type LoginProof = { requestId: string; claimSecret: string };

type StartLoginResult = {
  requestId: string;
  expiresAt: string;
  /** What to deliver; null for anyone who gets no message. */
  notice: Notice | null;
};

type ClaimLoginResult = {
  userId: string;
  person: NoticePerson;
  deviceLabel: string;
  newDevice: boolean;
  session: { token: string };
};

type SignInRequest = {
  requestId: string;
  userId: string;
  name: string;
  role: UserRole;
  phone: string | null;
  deviceLabel: string;
  createdAt: string;
  expiresAt: string;
};

/** The high-entropy claim secret is never stored, preventing offline guesses from SQL alone. */
function loginCodeHash(proof: LoginProof, code: string): Promise<string> {
  return sha256Hex(
    JSON.stringify(["login-code", proof.requestId, proof.claimSecret, code]),
  );
}

/** A lookup key for someone who is not there, so both paths read one row. */
const missingId = (identifierHash: string) =>
  `missing:${identifierHash.slice(0, 28)}`;

/** Sign-in works for active accounts and for the developer finishing /setup. */
function mayStart(status: string, role: UserRole | null): boolean {
  return (
    !!role &&
    (status === "active" || (status === "pending" && role === "developer"))
  );
}

async function sentRecently(
  tx: Transaction,
  budgetKey: string,
  now: number,
  max: number,
) {
  return (
    await tx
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
      .limit(max)
      .for("update")
  ).length;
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
  // blocked identifiers all cost one indexed lookup.
  const candidate = (
    await db
      .select({ id: users.id })
      .from(users)
      .where(eq(column, identifier.value))
      .limit(1)
  )[0];
  const installationId = meta.installationId;
  return db.transaction(async (tx) => {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const target = (
      await tx
        .select({
          id: users.id,
          name: users.name,
          phone: users.phone,
          role: users.role,
          status: users.status,
          authVersion: users.authVersion,
        })
        .from(users)
        .where(
          and(
            eq(users.id, candidate?.id ?? missingId(identifierHash)),
            eq(column, identifier.value),
          ),
        )
        .limit(1)
        .for("update")
    )[0];
    const role = parseUserRole(target?.role);
    const account = target && mayStart(target.status, role) ? target : null;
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
        existing.installationId !== installationId ||
        existing.consumedAt ||
        existing.expiresAt <= nowIso ||
        existing.attempts >= LOGIN_CODE_ATTEMPTS
      )
        throw new AuthFlowError("invalid_code");
      return {
        requestId: existing.id,
        expiresAt: existing.expiresAt,
        notice: null,
      };
    }
    const budgetKey = await sha256Hex(
      account ? `user:${account.id}` : `unknown:${identifierHash}`,
    );
    // Over the limit the request is still accepted, so the person can reach
    // the code box and type a created code. It only sends nothing, and it is
    // counted apart so that one alert goes out rather than one per request.
    const held =
      (await sentRecently(tx, budgetKey, now, START_MAX_PER_WINDOW)) >=
      START_MAX_PER_WINDOW;
    const heldKey = held ? await sha256Hex(`held:${budgetKey}`) : null;
    const firstHeld =
      !!heldKey && (await sentRecently(tx, heldKey, now, 1)) === 0;
    // A code is made and hashed for every request, so the work is identical.
    const code = generateLoginCode();
    const expiresAt = new Date(now + LOGIN_CODE_TTL_MS).toISOString();
    try {
      await tx.insert(loginCodes).values({
        id: input.requestId,
        userId: account?.id ?? null,
        authVersion: account?.authVersion ?? null,
        identifierHash,
        budgetKey: heldKey ?? budgetKey,
        claimSecretHash,
        installationId,
        deviceLabel: meta.label.slice(0, 100),
        otpHash: await loginCodeHash(input, code),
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
    let notice: Notice | null = null;
    // The waiting developer's code came from /setup, so nothing is sent.
    if (account && role && account.status === "active") {
      const person = {
        id: account.id,
        name: account.name,
        role,
        phone: account.phone,
      };
      if (!held)
        notice = {
          kind: "sign-in-code",
          person,
          code,
          expiresAt,
          deviceLabel: meta.label,
        };
      else if (firstHeld) notice = { kind: "code-limit", person };
    }
    return { requestId: input.requestId, expiresAt, notice };
  });
}

/**
 * The request's own code is checked first, then the live created code of the
 * same person. A wrong guess counts against both. Consumption, activation of a
 * waiting developer and the new session commit or roll back together.
 */
export async function claimLogin(
  db: Database,
  input: LoginClaimRequest,
  meta: DeviceMeta,
  secret: string | undefined,
): Promise<ClaimLoginResult | null> {
  const initial = (
    await db
      .select()
      .from(loginCodes)
      .where(eq(loginCodes.id, input.requestId))
      .limit(1)
  )[0];
  if (!initial) return null;
  const [claimSecretHash, codeHash] = await Promise.all([
    sha256Hex(input.claimSecret),
    loginCodeHash(input, input.code),
  ]);
  // Unknown identifiers take the same steps as known ones, against no one.
  const holder = initial.userId ?? missingId(initial.identifierHash);
  return db.transaction(async (tx) => {
    const target = (await lockUsers(tx, [holder])).get(holder);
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
      row.attempts >= LOGIN_CODE_ATTEMPTS
    )
      return null;
    const role = parseUserRole(target?.role);
    const account =
      target &&
      role &&
      target.id === row.userId &&
      target.authVersion === row.authVersion &&
      mayStart(target.status, role)
        ? target
        : null;
    const created = (
      await tx
        .select()
        .from(loginCodes)
        .where(
          and(
            eq(loginCodes.userId, holder),
            eq(loginCodes.budgetKey, createdCodeBudgetKey(holder)),
            isNull(loginCodes.consumedAt),
          ),
        )
        .orderBy(desc(loginCodes.createdAt))
        .limit(1)
        .for("update")
    )[0];
    const live =
      account &&
      created &&
      created.expiresAt > at &&
      created.attempts < CREATED_CODE_ATTEMPTS &&
      created.authVersion === account.authVersion
        ? created
        : null;
    // A waiting developer has no requested code, only the /setup one.
    const ownCode =
      account?.status === "active" && timingSafeEqual(row.otpHash, codeHash);
    const createdCode =
      !ownCode &&
      !!live &&
      timingSafeEqual(
        live.otpHash,
        await createdCodeHash(secret, live.id, holder, input.code),
      );
    if (!account || !role || (!ownCode && !createdCode)) {
      await countWrongGuess(tx, row);
      if (live) await countWrongGuess(tx, live);
      return null;
    }
    if (createdCode && live) {
      const spent = await tx
        .update(loginCodes)
        .set({ consumedAt: at })
        .where(
          and(
            eq(loginCodes.id, live.id),
            isNull(loginCodes.consumedAt),
            gt(loginCodes.expiresAt, at),
            lt(loginCodes.attempts, CREATED_CODE_ATTEMPTS),
          ),
        );
      if (changedRows(spent) !== 1) return null;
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
    if (account.status === "pending") {
      const activated = await tx
        .update(users)
        .set({ status: "active", updatedAt: at })
        .where(
          and(
            eq(users.id, account.id),
            eq(users.status, "pending"),
            eq(users.authVersion, account.authVersion),
          ),
        );
      if (changedRows(activated) !== 1) return null;
    }
    // Locking read: a concurrent claim for the same user and installation
    // serializes behind the users lock above and must see the winner's device
    // row instead of inserting a second one.
    const existingDevice = (
      await tx
        .select()
        .from(devices)
        .where(
          and(
            eq(devices.userId, account.id),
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
        account.id,
        meta,
        { approvedAt: at },
        {
          userId: account.id,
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
      userId: account.id,
      person: {
        id: account.id,
        name: account.name,
        role,
        phone: account.phone,
      },
      deviceLabel: meta.label,
      newDevice: !existingDevice || !!existingDevice.revokedAt,
      session,
    };
  });
}

async function countWrongGuess(
  tx: Transaction,
  row: { id: string; attempts: number },
) {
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
}

/**
 * Who is waiting for a code right now: request details only, never a code.
 * Only the developer's private chat may include the developer.
 */
export async function listSignInRequests(
  db: Db,
  options: {
    includeDeveloper: boolean;
    userId?: string;
    cursor?: string;
    limit?: number;
  },
): Promise<{ requests: SignInRequest[]; nextCursor: string | null }> {
  const pageSize = options.limit ?? 10;
  const nowIso = new Date().toISOString();
  const rows = await db
    .select({
      requestId: loginCodes.id,
      userId: users.id,
      name: users.name,
      role: users.role,
      phone: users.phone,
      deviceLabel: loginCodes.deviceLabel,
      createdAt: loginCodes.createdAt,
      expiresAt: loginCodes.expiresAt,
    })
    .from(loginCodes)
    .innerJoin(users, eq(loginCodes.userId, users.id))
    .where(
      and(
        isNull(loginCodes.consumedAt),
        gt(loginCodes.expiresAt, nowIso),
        lt(loginCodes.attempts, LOGIN_CODE_ATTEMPTS),
        // Created codes have no claim secret; only real requests are listed.
        ne(loginCodes.claimSecretHash, ""),
        eq(users.status, "active"),
        eq(users.authVersion, loginCodes.authVersion),
        options.includeDeveloper ? undefined : ne(users.role, "developer"),
        options.cursor ? gt(loginCodes.id, options.cursor) : undefined,
        options.userId ? eq(loginCodes.userId, options.userId) : undefined,
      ),
    )
    .orderBy(asc(loginCodes.id))
    .limit(pageSize + 1);
  return {
    requests: rows
      .slice(0, pageSize)
      .map((row) => ({ ...row, role: parseUserRole(row.role) ?? "staff" })),
    nextCursor:
      rows.length > pageSize ? (rows[pageSize - 1]?.requestId ?? null) : null,
  };
}
