import { and, eq } from "drizzle-orm";
import { string } from "zod";
import type { StaffAccount } from "@kataria-syntex/shared/auth";
import { users, workRoles } from "../db/schema";
import {
  createTelegramPendingAction,
  type TelegramActionInput,
} from "../db/telegram-admin";
import type { Env } from "../env";
import type { Database } from "../lib/db";
import { detectIdentifier } from "../lib/identifier";
import {
  sendTelegramMessage,
  type TelegramInlineButton,
} from "../lib/telegram";
import { AuthFlowError } from "./errors";
import { managementRead, type TelegramManagementActor } from "./management";
import type { TelegramActor } from "./telegram-authority";
import { telegramCompactId } from "./telegram-input";

export type BotContext = Readonly<{
  db: Database;
  env: Env;
  actor: TelegramActor;
}>;
export function botManagementActor(
  context: BotContext,
  confirmationNonce?: string,
): TelegramManagementActor {
  return {
    source: "telegram",
    env: context.env,
    telegram: context.actor,
    ...(confirmationNonce ? { confirmationNonce } : {}),
  };
}

/** Provider requests happen after database work, with bounded plain text and no implicit retries. */
export async function botReply(
  context: BotContext,
  text: string,
  keyboard?: TelegramInlineButton[][],
): Promise<void> {
  const chunks: string[] = [];
  let remaining = text || "No records.";
  while (remaining && chunks.length < 4) {
    let end = Math.min(3500, remaining.length);
    const last = remaining.charCodeAt(end - 1);
    if (end < remaining.length && last >= 0xd800 && last <= 0xdbff) end--;
    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end);
  }
  for (const [index, chunk] of chunks.slice(0, 4).entries()) {
    const sent = await sendTelegramMessage(
      context.env,
      context.actor.chatId,
      chunk,
      index === Math.min(chunks.length, 4) - 1 ? keyboard : undefined,
    );
    if (!sent) break;
  }
}

export async function botStaff(
  context: BotContext,
  reference: string,
): Promise<StaffAccount> {
  const id = string().uuid().safeParse(reference);
  const identifier = id.success ? null : detectIdentifier(reference);
  if (!id.success && !identifier) throw new AuthFlowError("invalid_identifier");
  return managementRead(context.db, botManagementActor(context), async (tx) => {
    const column = id.success
      ? users.id
      : identifier?.type === "phone"
        ? users.phone
        : identifier?.type === "email"
          ? users.email
          : users.username;
    const target = id.success
      ? id.data.toLowerCase()
      : (identifier?.value ?? "");
    const row = (
      await tx
        .select({
          id: users.id,
          name: users.name,
          username: users.username,
          phone: users.phone,
          email: users.email,
          workRoleId: users.workRoleId,
          workRoleName: workRoles.name,
          status: users.status,
          permissionVersion: users.permissionVersion,
        })
        .from(users)
        .leftJoin(workRoles, eq(users.workRoleId, workRoles.id))
        .where(and(eq(users.role, "staff"), eq(column, target)))
        .limit(1)
    )[0];
    if (
      !row ||
      !row.phone ||
      !row.username ||
      (row.status !== "active" && row.status !== "disabled")
    )
      throw new AuthFlowError("not_found", 404);
    return {
      ...row,
      username: row.username,
      phone: row.phone,
      role: "staff",
      status: row.status,
    };
  });
}

export async function botPropose(
  context: BotContext,
  action: TelegramActionInput,
  summary: string,
): Promise<void> {
  const pending = await context.db.transaction((tx) =>
    createTelegramPendingAction(tx, context.env, context.actor, action),
  );
  if (!pending) return;
  await botReply(
    context,
    `${summary}\n\nRequested by Telegram user ${context.actor.actorId}. Only this person can confirm. Expires in 5 minutes.`,
    [
      [
        {
          text: "Confirm",
          callback_data: `confirm:${telegramCompactId(pending.nonce)}`,
        },
        {
          text: "Cancel",
          callback_data: `cancel:${telegramCompactId(pending.nonce)}`,
        },
      ],
    ],
  );
}

export const BOT_MAIN_KEYBOARD: TelegramInlineButton[][] = [
  [
    { text: "Staff", callback_data: "menu:staff" },
    { text: "Work roles", callback_data: "menu:roles" },
  ],
  [
    { text: "Sign-in codes", callback_data: "menu:codes" },
    { text: "Logs", callback_data: "menu:logs" },
  ],
  [
    { text: "Management history", callback_data: "menu:events" },
    { text: "Status", callback_data: "menu:status" },
  ],
];

export function botHelpText(primaryOwner: boolean): string {
  return [
    "Threads management",
    "",
    "Staff: /staff, /add_staff, /edit_staff, /assign_role",
    "Access: /disable_staff, /enable_staff, /reset_staff, /devices, /revoke_device",
    "Roles: /roles, /add_role, /edit_role",
    "Sign-in codes: /codes or /code USER",
    "Logs: /logs and /events",
    "Your Telegram ID: /whoami",
    ...(primaryOwner
      ? [
          "Bot administrators: /admins, /allow, /remove_admin",
          "Owner setup: /setup MOBILE in this private chat (empty database only).",
        ]
      : []),
    "",
    "Use buttons for common actions. Send a command without details for its input format. Separate fields with |; use \\| for a literal pipe.",
    "Commands run only in your private chat with this bot; the group chat delivers staff codes and alerts and grants no command authority.",
    "Stock changes stay in the app.",
  ].join("\n");
}
