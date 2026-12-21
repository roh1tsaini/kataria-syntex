import type { Database, Transaction } from "../lib/db";
import { managementEvents } from "../db/management-events";
import {
  consumeTelegramPendingAction,
  type TelegramActionInput,
  type TelegramActionKind,
} from "../db/telegram-admin";
import { generateId } from "../lib/token";
import { lockUsers, type LockedUser } from "./authority";
import { AuthorizationError } from "./errors";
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
export type ManagementActor = TelegramManagementActor;

export type ManagementAuthority = Readonly<{
  actorId: string;
  actorReference: string;
  primaryOwner: boolean;
  users: ReadonlyMap<string, LockedUser>;
}>;

/** Management reads and writes run only for the configured private-chat owner. */
async function lockManagementAuthority(
  tx: Transaction,
  actor: ManagementActor,
  targetUserId?: string,
): Promise<ManagementAuthority> {
  const authority = await authorizeTelegramAdmin(
    tx,
    actor.env,
    actor.telegram,
    { lock: true },
  );
  const users = targetUserId
    ? await lockUsers(tx, [targetUserId])
    : new Map<string, LockedUser>();
  return {
    actorId: authority.actorId,
    actorReference: `telegram:${authority.actorId}`,
    primaryOwner: authority.primaryOwner,
    users,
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

export type ManagementEventEntry = Readonly<{
  actorId: string;
  action: TelegramActionKind;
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
    if (
      !entry.actorId ||
      entry.actorId.length > 36 ||
      !entry.subjectId ||
      entry.subjectId.length > 36
    )
      throw new AuthorizationError();
  }
  await tx.insert(managementEvents).values(
    entries.map((entry) => ({
      id: generateId(),
      actorId: entry.actorId,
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
    const authority = await lockManagementAuthority(tx, actor, targetUserId);
    if (!actor.confirmationNonce) throw new AuthorizationError();
    await consumeTelegramPendingAction(tx, actor.env, actor.telegram, {
      ...action,
      nonce: actor.confirmationNonce,
    });
    const { result, subjectId } = await write(tx, authority);
    await recordManagementEvent(tx, {
      actorId: authority.actorId,
      action: action.kind,
      subjectId,
    });
    return result;
  });
}
