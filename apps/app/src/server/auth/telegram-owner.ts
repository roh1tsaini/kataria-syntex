import type { Env } from "../env";
import { answerTelegramCallback } from "../lib/telegram";
import { createTelegramActor } from "./telegram-authority";
import { handleTelegramBotUpdate } from "./telegram-bot";
import type { TelegramUpdate } from "./telegram-input";

/**
 * Private-chat gateway for every bot command. The configured group chat is
 * sign-in code and alert delivery only and grants no command authority, so
 * all commands run here, in the sender's own private chat, after the webhook
 * secret, sender-numeric-ID==chat-ID and freshness checks. The bot handler
 * enforces the single configured private-chat owner (TELEGRAM_ADMIN_ID).
 */
export async function handleTelegramPrivateUpdate(
  env: Env,
  secretHeader: string,
  update: TelegramUpdate,
): Promise<void> {
  const incoming = update.callback_query;
  const message = incoming?.message ?? update.message;
  const sender = incoming?.from ?? update.message?.from;
  if (
    !message ||
    !sender ||
    sender.is_bot ||
    update.message?.sender_chat !== undefined ||
    message.chat.type !== "private"
  )
    return;
  const actor = createTelegramActor(env, secretHeader, {
    updateId: update.update_id,
    actorId: sender.id,
    chatId: message.chat.id,
    chatType: message.chat.type,
    messageTimestamp: message.date,
  });
  if (!actor) {
    if (incoming)
      await answerTelegramCallback(
        env,
        incoming.id,
        "This menu expired. Send /help for a fresh menu.",
      );
    return;
  }
  await handleTelegramBotUpdate(env, actor, update);
}
