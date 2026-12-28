import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import {
  createTelegramPendingAction,
  type TelegramActionInput,
  type TelegramPendingActionExpectation,
} from "../db/telegram-admin";
import type { Env } from "../env";
import type { Database } from "../lib/db";
import {
  sendTelegramMessage,
  type TelegramInlineButton,
} from "../lib/telegram";
import { tgChunks, type Markup } from "../lib/telegram-html";
import { AuthorizationError } from "./errors";
import { mayManage, type Manager, type UserChange } from "./management";
import { telegramTrust, type TelegramActor } from "./telegram-authority";
import { telegramCompactId } from "./telegram-input";
import { confirmationMessage } from "./telegram-messages";
import { getUser } from "./users";

export type BotContext = Readonly<{
  db: Database;
  env: Env;
  actor: TelegramActor;
}>;

export const botTrust = (context: BotContext) =>
  telegramTrust(context.env, context.actor);

export function botManager(
  context: BotContext,
  confirmation: TelegramPendingActionExpectation,
): Manager & { source: "telegram" } {
  return {
    source: "telegram",
    env: context.env,
    telegram: context.actor,
    confirmation,
  };
}

/** Every reply goes to the chat the command came from. */
export async function botReply(
  context: BotContext,
  message: Markup,
  keyboard?: TelegramInlineButton[][],
): Promise<void> {
  const chunks = tgChunks(message, 3500).slice(0, 4);
  for (const [index, chunk] of chunks.entries()) {
    const sent = await sendTelegramMessage(
      context.env,
      context.actor.chatId,
      chunk,
      index === chunks.length - 1 ? keyboard : undefined,
    );
    if (!sent) break;
  }
}

/**
 * The person a command names, only if this chat may do that to them: the group
 * never reaches the developer's account.
 */
export async function botPerson(
  context: BotContext,
  reference: string,
  change: UserChange,
): Promise<AuthUser> {
  const person = await getUser(context.db, reference);
  const rank = { source: "telegram", trust: botTrust(context) } as const;
  if (!mayManage(rank, person, change)) throw new AuthorizationError();
  return person;
}

export async function botPropose(
  context: BotContext,
  action: TelegramActionInput,
  summary: Markup,
): Promise<void> {
  const pending = await context.db.transaction((tx) =>
    createTelegramPendingAction(tx, context.env, context.actor, action),
  );
  // A replayed update already has its proposal.
  if (!pending) return;
  const nonce = telegramCompactId(pending.nonce);
  await botReply(
    context,
    confirmationMessage(summary, context.actor.firstName),
    [
      [
        { text: "Confirm", callback_data: `confirm:${nonce}` },
        { text: "Cancel", callback_data: `cancel:${nonce}` },
      ],
    ],
  );
}

export const BOT_MAIN_KEYBOARD: TelegramInlineButton[][] = [
  [
    { text: "Users", callback_data: "menu:users" },
    { text: "Signing in", callback_data: "menu:codes" },
  ],
  [
    { text: "History", callback_data: "menu:history" },
    { text: "Logs", callback_data: "menu:logs" },
  ],
  [{ text: "Status", callback_data: "menu:status" }],
];

export const BOT_BACK: TelegramInlineButton[] = [
  { text: "Main menu", callback_data: "menu:help" },
];
