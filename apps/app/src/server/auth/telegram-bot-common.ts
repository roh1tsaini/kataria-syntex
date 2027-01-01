import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import {
  createTelegramPendingAction,
  type TelegramActionInput,
  type TelegramPendingActionExpectation,
} from "../db/telegram-admin";
import type { Env } from "../env";
import type { Database } from "../lib/db";
import {
  answerTelegramCallback,
  editTelegramMessage,
  sendTelegramMessage,
  type TelegramInlineButton,
  type TelegramReplyMarkup,
} from "../lib/telegram";
import { tg, tgChunks, type Markup } from "../lib/telegram-html";
import { AuthorizationError } from "./errors";
import { mayManage, type Manager, type UserChange } from "./management";
import {
  telegramTrust,
  type TelegramActor,
  type TelegramUpdateSource,
} from "./telegram-authority";
import { telegramCompactId } from "./telegram-input";
import { confirmationMessage } from "./telegram-messages";
import { getUser } from "./users";

export type BotContext = {
  db: Database;
  env: Env;
  actor: TelegramActor;
  source: TelegramUpdateSource;
  editMessageId?: number;
  callbackId?: string;
  callbackAnswered: boolean;
};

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

/** Answers the tapped button's callback query once (pop-up text when provided). */
export async function botToast(
  context: BotContext,
  text?: string,
  showAlert = false,
): Promise<void> {
  if (!context.callbackId || context.callbackAnswered) return;
  context.callbackAnswered = true;
  await answerTelegramCallback(
    context.env,
    context.callbackId,
    text,
    showAlert,
  );
}

/** Always sends a new message and returns its provider message id. */
export async function botSend(
  context: BotContext,
  message: Markup,
  replyMarkup?: TelegramReplyMarkup,
): Promise<number | null> {
  const chunks = tgChunks(message, 3500).slice(0, 4);
  let firstId: number | null = null;
  for (const [index, chunk] of chunks.entries()) {
    const sent = await sendTelegramMessage(
      context.env,
      context.actor.chatId,
      chunk,
      index === chunks.length - 1 ? replyMarkup : undefined,
    );
    if (!sent) break;
    firstId ??= sent.messageId;
  }
  return firstId;
}

/**
 * Edits the current bot message on button taps so the chat stays tidy; sends
 * a new message on typed messages or when Telegram cannot edit the old one.
 */
export async function botShow(
  context: BotContext,
  message: Markup,
  keyboard?: TelegramInlineButton[][],
): Promise<number | null> {
  const chunks = tgChunks(message, 3500).slice(0, 4);
  if (context.editMessageId && chunks.length === 1) {
    const edited = await editTelegramMessage(
      context.env,
      context.actor.chatId,
      context.editMessageId,
      chunks[0],
      keyboard,
    );
    if (edited) return context.editMessageId;
  }
  return botSend(context, message, keyboard);
}

/**
 * Sends a guided question:
 * - In the private chat, a single message carries the inline buttons.
 * - In the trusted group (privacy mode ON), the question uses force_reply with
 *   selective so only the person who started the flow is prompted to reply, and
 *   any buttons sit on a compact follow-up message.
 */
export async function botAsk(
  context: BotContext,
  message: Markup,
  controls: TelegramInlineButton[][],
  placeholder?: string,
): Promise<number | null> {
  if (botTrust(context) === "developer") {
    return botShow(context, message, controls);
  }
  const questionMessageId = await botSend(context, message, {
    type: "force_reply",
    selective: true,
    placeholder,
  });
  if (controls.length > 0) {
    const label = tg`Options for ${context.actor.firstName}:`;
    if (context.editMessageId) {
      const edited = await editTelegramMessage(
        context.env,
        context.actor.chatId,
        context.editMessageId,
        label,
        controls,
      );
      if (!edited) await botSend(context, label, controls);
    } else {
      await botSend(context, label, controls);
    }
  }
  return questionMessageId;
}

/**
 * The person an action names, only if this chat may do that to them: the
 * group never reaches the developer's account.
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

/**
 * Creates a single-use 5-minute confirmation and shows Confirm/Cancel buttons
 * (plus any extra buttons such as Change something on Add staff review).
 */
export async function botPropose(
  context: BotContext,
  action: TelegramActionInput,
  summary: Markup,
  options: {
    extraRows?: (nonce: string) => TelegramInlineButton[][];
    sendNew?: boolean;
  } = {},
): Promise<string | null> {
  const pending = await context.db.transaction((tx) =>
    createTelegramPendingAction(tx, context.env, context.actor, action),
  );
  // A replayed update already has its proposal.
  if (!pending) return null;
  const nonce = telegramCompactId(pending.nonce);
  const keyboard: TelegramInlineButton[][] = [
    [
      { text: "Confirm", callback_data: `confirm:${nonce}` },
      { text: "Cancel", callback_data: `cancel:${nonce}` },
    ],
    ...(options.extraRows ? options.extraRows(pending.nonce) : []),
  ];
  const text = confirmationMessage(summary, context.actor.firstName);
  if (options.sendNew) await botSend(context, text, keyboard);
  else await botShow(context, text, keyboard);
  return pending.nonce;
}

export const BOT_MAIN_KEYBOARD: TelegramInlineButton[][] = [
  [
    { text: "👥 People", callback_data: "menu:users" },
    { text: "➕ Add staff", callback_data: "flow:add" },
  ],
  [
    { text: "🔑 Who is signing in", callback_data: "menu:codes" },
    { text: "🕒 Logs", callback_data: "menu:history" },
  ],
  [{ text: "💚 App health", callback_data: "menu:health" }],
];

export const BOT_HOME_ROW: TelegramInlineButton[] = [
  { text: "🏠 Main menu", callback_data: "menu:main" },
];

/** A button that opens one person. */
export const personRow = (
  userId: string,
  text = "⬅️ Back",
): TelegramInlineButton[] => [
  { text, callback_data: `users:${telegramCompactId(userId)}` },
];
