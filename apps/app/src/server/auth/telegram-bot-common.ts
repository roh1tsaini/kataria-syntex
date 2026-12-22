import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import {
  createTelegramPendingAction,
  type TelegramActionInput,
} from "../db/telegram-admin";
import type { Env } from "../env";
import type { Database } from "../lib/db";
import {
  sendTelegramMessage,
  type TelegramInlineButton,
} from "../lib/telegram";
import type { TelegramManagementActor } from "./management";
import { getUser } from "./staff";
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

export async function botUser(
  context: BotContext,
  reference: string,
): Promise<AuthUser> {
  return getUser(context.db, reference);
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
    { text: "Users", callback_data: "menu:users" },
    { text: "Sign-in codes", callback_data: "menu:codes" },
  ],
  [
    { text: "Logs", callback_data: "menu:logs" },
    { text: "Management history", callback_data: "menu:events" },
  ],
  [{ text: "Status", callback_data: "menu:status" }],
];

export function botHelpText(): string {
  return [
    "threads. management",
    "",
    "Users: /users, /add_user, /edit_user",
    "Access: /disable_user, /enable_user, /reset_user, /devices, /revoke_device",
    "Sign-in codes: /codes or /code USER",
    "Logs: /logs and /events",
    "Your Telegram ID: /whoami",
    "Owner setup: /setup MOBILE in this private chat (empty database only).",
    "",
    "Use buttons for common actions. Send a command without details for its input format. Separate fields with |; use \\| for a literal pipe.",
    "Commands run only in your private chat with this bot; the group chat receives sign-in codes and alerts and grants no command authority.",
    "Stock changes stay in the app.",
  ].join("\n");
}
