import { and, asc, eq, gt, ne } from "drizzle-orm";
import type { TelegramAuthorityEnvironment } from "./telegram-authority";
import { telegramAdminTargetId } from "./telegram-authority";
import { AuthorizationError, AuthFlowError } from "./errors";
import {
  managementMutation,
  managementRead,
  type ManagementActor,
} from "./management";
import { telegramAdmins, telegramPendingActions } from "../db/telegram-admin";
import type { Database } from "../lib/db";

const TELEGRAM_ADMIN_PAGE_SIZE = 50;
const telegramIdPattern = /^\d{1,16}$/;

export type TelegramAdminAction = Readonly<{
  kind: "admin.add" | "admin.remove";
  payload: Readonly<{ telegramId: string }>;
}>;

function normalizedTelegramId(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value !== "string" || !telegramIdPattern.test(value)) return null;
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric > 0 ? String(numeric) : null;
}

function configuredPrimaryOwnerId(env: TelegramAuthorityEnvironment): string {
  const id = normalizedTelegramId(env.TELEGRAM_ADMIN_ID);
  if (!id) throw new AuthorizationError();
  return id;
}

function parseCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) return undefined;
  const normalized = normalizedTelegramId(cursor);
  if (!normalized) throw new AuthFlowError("invalid_request");
  return normalized;
}

function targetTelegramId(
  env: TelegramAuthorityEnvironment,
  candidate: unknown,
): string {
  return telegramAdminTargetId(env, candidate);
}

/** Canonical action shared by bot proposal and management execution. */
export function telegramAdminAction(
  env: TelegramAuthorityEnvironment,
  telegramId: unknown,
  enabled: boolean,
): TelegramAdminAction {
  if (typeof enabled !== "boolean") throw new AuthFlowError("invalid_request");
  const target = targetTelegramId(env, telegramId);
  return {
    kind: enabled ? "admin.add" : "admin.remove",
    payload: { telegramId: target },
  };
}

function telegramAdminRow(row: typeof telegramAdmins.$inferSelect) {
  const telegramId = normalizedTelegramId(row.telegramId);
  if (
    !telegramId ||
    telegramId !== row.telegramId ||
    (row.enabled !== 0 && row.enabled !== 1) ||
    !Number.isFinite(Date.parse(row.createdAt)) ||
    !Number.isFinite(Date.parse(row.updatedAt))
  ) {
    throw new AuthFlowError("auth_not_ready", 503);
  }
  return {
    telegramId,
    enabled: row.enabled === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listTelegramAdmins(
  db: Database,
  actor: ManagementActor,
  env: TelegramAuthorityEnvironment,
  cursor?: string,
) {
  const primaryOwnerId = configuredPrimaryOwnerId(env);
  const after = parseCursor(cursor);
  return managementRead(db, actor, async (tx, authority) => {
    if (!authority.primaryOwner) throw new AuthorizationError();
    const rows = await tx
      .select()
      .from(telegramAdmins)
      .where(
        and(
          ne(telegramAdmins.telegramId, primaryOwnerId),
          after ? gt(telegramAdmins.telegramId, after) : undefined,
        ),
      )
      .orderBy(asc(telegramAdmins.telegramId))
      .limit(TELEGRAM_ADMIN_PAGE_SIZE + 1);
    const page = rows.slice(0, TELEGRAM_ADMIN_PAGE_SIZE);
    return {
      admins: page.map(telegramAdminRow),
      primaryOwnerId,
      nextCursor:
        rows.length > TELEGRAM_ADMIN_PAGE_SIZE
          ? (page.at(-1)?.telegramId ?? null)
          : null,
    };
  });
}

export async function addTelegramAdmin(
  db: Database,
  actor: ManagementActor,
  env: TelegramAuthorityEnvironment,
  telegramId: unknown,
): Promise<{ ok: true }> {
  const target = targetTelegramId(env, telegramId);
  const action = telegramAdminAction(env, target, true);

  return managementMutation(db, actor, action, async (tx, authority) => {
    if (!authority.primaryOwner) throw new AuthorizationError();
    const existing = (
      await tx
        .select()
        .from(telegramAdmins)
        .where(eq(telegramAdmins.telegramId, target))
        .limit(1)
        .for("update")
    )[0];
    const at = new Date().toISOString();
    if (existing) {
      await tx
        .update(telegramAdmins)
        .set({ enabled: 1, updatedAt: at })
        .where(eq(telegramAdmins.telegramId, target));
    } else {
      await tx.insert(telegramAdmins).values({
        telegramId: target,
        enabled: 1,
        createdAt: at,
        updatedAt: at,
      });
    }
    return { result: { ok: true }, subjectId: target };
  });
}

export async function removeTelegramAdmin(
  db: Database,
  actor: ManagementActor,
  env: TelegramAuthorityEnvironment,
  telegramId: unknown,
): Promise<{ ok: true }> {
  const target = targetTelegramId(env, telegramId);
  const action = telegramAdminAction(env, target, false);

  return managementMutation(db, actor, action, async (tx, authority) => {
    if (!authority.primaryOwner) throw new AuthorizationError();
    const existing = (
      await tx
        .select()
        .from(telegramAdmins)
        .where(eq(telegramAdmins.telegramId, target))
        .limit(1)
        .for("update")
    )[0];
    const at = new Date().toISOString();
    if (existing) {
      await tx
        .update(telegramAdmins)
        .set({ enabled: 0, updatedAt: at })
        .where(eq(telegramAdmins.telegramId, target));
    }
    await tx
      .update(telegramPendingActions)
      .set({ status: "cancelled", cancelledAt: at })
      .where(
        and(
          eq(telegramPendingActions.actorId, target),
          eq(telegramPendingActions.status, "pending"),
        ),
      );
    return { result: { ok: true }, subjectId: target };
  });
}
