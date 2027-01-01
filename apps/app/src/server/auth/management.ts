/**
 * The one path for changing users, shared by the app and Telegram: who is
 * asking, whom they may touch, the row locks and the History actor.
 */
import {
  canManageUser,
  isManager,
  NO_ACCESS,
  parseUserRole,
  type UserRole,
} from "@kataria-syntex/shared/access";
import {
  consumeTelegramPendingAction,
  type TelegramPendingActionExpectation,
} from "../db/telegram-admin";
import type { Database, Transaction } from "../lib/db";
import { historyActor, type HistoryActor } from "../modules/history";
import { lockSessionAuthority, lockUsers, type LockedUser } from "./authority";
import { AuthorizationError } from "./errors";
import type { Actor } from "./session";
import {
  telegramTrust,
  type TelegramActor,
  type TelegramAuthorityEnvironment,
  type TelegramTrust,
} from "./telegram-authority";

/** A signed-in manager in the app, or a confirmed Telegram action. */
export type Manager =
  | { source: "app"; auth: Actor }
  | {
      source: "telegram";
      env: TelegramAuthorityEnvironment;
      telegram: TelegramActor;
      confirmation: TelegramPendingActionExpectation;
    };

/** What a manager is, for the who-may-touch-whom rule. */
type ManagerRank =
  | { source: "app"; role: UserRole }
  | { source: "telegram"; trust: TelegramTrust };

/** "profile" is name, phone and email; "details" is reset, codes and devices; "authority" is role, access and blocking. */
export type UserChange = "profile" | "details" | "authority";

/**
 * In the app an admin manages staff and the developer manages admins and staff.
 * In Telegram both chats manage admins and staff. Only the developer's private
 * chat reaches the developer's account, and never its role, access or status.
 * The developer changes their own name, phone and email in the app too. Nothing
 * else about that account can be done there, so an open session cannot make
 * itself a sign-in code.
 */
export function mayManage(
  rank: ManagerRank,
  target: Readonly<{ role: UserRole }>,
  change: UserChange,
): boolean {
  if (
    rank.source === "app" &&
    rank.role === "developer" &&
    target.role === "developer"
  )
    return change === "profile";
  if (rank.source === "app")
    return canManageUser({ role: rank.role, access: NO_ACCESS }, target);
  if (target.role !== "developer") return true;
  return rank.trust === "developer" && change !== "authority";
}

type Authority = Readonly<{
  history: HistoryActor;
  /** The target, every active admin and, in the app, the manager: all locked. */
  users: ReadonlyMap<string, LockedUser>;
  assert: (target: { role: UserRole }, change: UserChange) => void;
}>;

const telegramHistoryActor = (actor: TelegramActor): HistoryActor => ({
  id: `telegram:${actor.actorId}`,
  name: `${actor.firstName} (Telegram)`,
});

function authorityFor(
  rank: ManagerRank,
  history: HistoryActor,
  users: ReadonlyMap<string, LockedUser>,
): Authority {
  return {
    history,
    users,
    assert: (target, change) => {
      if (!mayManage(rank, target, change)) throw new AuthorizationError();
    },
  };
}

/**
 * Locks, rechecks the manager's authority under those locks and, for Telegram,
 * consumes the single-use confirmation, all with the write in one transaction.
 */
export async function managedTransaction<T>(
  db: Database,
  manager: Manager,
  targetId: string | null,
  write: (tx: Transaction, authority: Authority) => Promise<T>,
): Promise<T> {
  const run = async (tx: Transaction) => {
    const lockOptions = { activeAdmins: targetId !== null };
    if (manager.source === "app") {
      const { auth } = manager;
      const users = await lockUsers(
        tx,
        targetId ? [auth.userId, targetId] : [auth.userId],
        lockOptions,
      );
      await lockSessionAuthority(tx, auth, users);
      const role = parseUserRole(users.get(auth.userId)?.role);
      if (!role || !isManager({ role, access: NO_ACCESS }))
        throw new AuthorizationError();
      return write(
        tx,
        authorityFor({ source: "app", role }, historyActor(auth), users),
      );
    }
    const trust = telegramTrust(manager.env, manager.telegram);
    const users = targetId
      ? await lockUsers(tx, [targetId], lockOptions)
      : new Map<string, LockedUser>();
    await consumeTelegramPendingAction(
      tx,
      manager.env,
      manager.telegram,
      manager.confirmation,
    );
    return write(
      tx,
      authorityFor(
        { source: "telegram", trust },
        telegramHistoryActor(manager.telegram),
        users,
      ),
    );
  };
  return db.transaction(run, { isolationLevel: "read committed" });
}
