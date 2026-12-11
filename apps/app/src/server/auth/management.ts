import type { ManagementAction } from "@kataria-syntex/shared/security-admin-core";
import type { Database, Transaction } from "../lib/db";
import { managementEvents } from "../db/management-events";
import {
  consumeTelegramPendingAction,
  type TelegramActionInput,
} from "../db/telegram-admin";
import { generateId } from "../lib/token";
import {
  configuredOwnerId,
  lockSuperAdmin,
  lockUsers,
  type LockedUser,
} from "./authority";
import { AuthorizationError } from "./errors";
import { requireRecentOwnerProof } from "./owner-login";
import type { AuthContext } from "./session";
import {
  authorizeTelegramAdmin,
  type TelegramActor,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";

export type TelegramManagementActor = Readonly<{
  source: "telegram";
  env: TelegramAuthorityEnvironment;
  telegram: TelegramActor;
  confirmationNonce?: string;
}>;
export type ManagementActor = AuthContext | TelegramManagementActor;
type ManagementAuthority = Readonly<{
  ownerUserId: string;
  actorSource: "session" | "telegram";
  actorId: string;
  /** Recorded author reference for role metadata; never a fabricated owner user. */
  actorReference: string;
  primaryOwner: boolean;
  users: ReadonlyMap<string, LockedUser>;
}>;

export function isTelegramManagementActor(
  actor: ManagementActor,
): actor is TelegramManagementActor {
  return "source" in actor && actor.source === "telegram";
}

/** All management paths lock involved users first, then session or Telegram ACL authority. */
async function lockManagementAuthority(
  tx: Transaction,
  actor: ManagementActor,
  targetUserId?: string,
  write = false,
): Promise<ManagementAuthority> {
  if (!isTelegramManagementActor(actor)) {
    const authority = await lockSuperAdmin(tx, actor, targetUserId);
    if (write) requireRecentOwnerProof(authority.session.totpVerifiedAt);
    return {
      ownerUserId: actor.userId,
      actorSource: "session",
      actorId: actor.userId,
      actorReference: actor.userId,
      primaryOwner: true,
      users: authority.users,
    };
  }
  const ownerUserId = await configuredOwnerId(tx);
  if (!ownerUserId) throw new AuthorizationError();
  const locked = await lockUsers(
    tx,
    targetUserId ? [ownerUserId, targetUserId] : [ownerUserId],
  );
  const owner = locked.users.get(ownerUserId);
  if (owner?.role !== "super_admin" || owner.status !== "active")
    throw new AuthorizationError();
  const authority = await authorizeTelegramAdmin(
    tx,
    actor.env,
    actor.telegram,
    { lock: true },
  );
  return {
    ownerUserId,
    actorSource: "telegram",
    actorId: authority.actorId,
    actorReference: `telegram:${authority.actorId}`,
    primaryOwner: authority.primaryOwner,
    users: locked.users,
  };
}

export async function managementRead<T>(
  db: Database,
  actor: ManagementActor,
  read: (tx: Transaction, authority: ManagementAuthority) => Promise<T>,
  targetUserId?: string,
): Promise<T> {
  return db.transaction(async (tx) =>
    read(tx, await lockManagementAuthority(tx, actor, targetUserId)),
  );
}

type ManagementEventEntry = Readonly<{
  actorSource: "session" | "telegram";
  actorId: string;
  ownerUserId: string;
  action: ManagementAction;
  subjectId: string;
  at?: string;
}>;

/** Writes non-secret management audit rows; never accepts or stores codes or credentials. */
export async function recordManagementEvents(
  tx: Transaction,
  entries: readonly ManagementEventEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const now = new Date().toISOString();
  for (const entry of entries) {
    if (!entry.subjectId || entry.subjectId.length > 36)
      throw new AuthorizationError();
  }
  await tx.insert(managementEvents).values(
    entries.map((entry) => ({
      id: generateId(),
      actorSource: entry.actorSource,
      actorId: entry.actorId,
      ownerUserId: entry.ownerUserId,
      action: entry.action,
      subjectId: entry.subjectId,
      at: entry.at ?? now,
    })),
  );
}

export async function recordManagementEvent(
  tx: Transaction,
  entry: ManagementEventEntry,
): Promise<void> {
  await recordManagementEvents(tx, [entry]);
}

/** Confirmation consumption, domain changes and their real-actor audit commit or roll back together. */
export async function managementMutation<T>(
  db: Database,
  actor: ManagementActor,
  action: TelegramActionInput,
  write: (
    tx: Transaction,
    authority: ManagementAuthority,
  ) => Promise<{ result: T; subjectId: string }>,
  targetUserId?: string,
): Promise<T> {
  return db.transaction(async (tx) => {
    const authority = await lockManagementAuthority(
      tx,
      actor,
      targetUserId,
      true,
    );
    if (
      (action.kind === "admin.add" || action.kind === "admin.remove") &&
      !authority.primaryOwner
    )
      throw new AuthorizationError();
    if (isTelegramManagementActor(actor)) {
      if (!actor.confirmationNonce) throw new AuthorizationError();
      await consumeTelegramPendingAction(tx, actor.env, actor.telegram, {
        ...action,
        nonce: actor.confirmationNonce,
      });
    }
    const { result, subjectId } = await write(tx, authority);
    await recordManagementEvent(tx, {
      actorSource: authority.actorSource,
      actorId: authority.actorId,
      ownerUserId: authority.ownerUserId,
      action: action.kind,
      subjectId,
    });
    return result;
  });
}
