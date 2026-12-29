/**
 * The entry for every update: only the developer's private chat and the
 * trusted group get further. Everything else, and ordinary group talk, is
 * silence.
 */
import type { Env } from "../env";
import { consumeFastBudget } from "../lib/fast-budget";
import { sendTelegramMessage } from "../lib/telegram";
import {
  createTelegramActor,
  isFreshTelegramMessage,
  telegramChatTrust,
  validTelegramWebhookSecret,
} from "./telegram-authority";
import { handleTelegramBotUpdate } from "./telegram-bot";
import { parseTelegramCommand, type TelegramUpdate } from "./telegram-input";
import { replies } from "./telegram-messages";

export async function handleTelegramUpdate(
  env: Env,
  secretHeader: string,
  update: TelegramUpdate,
): Promise<void> {
  const incoming = update.callback_query;
  const message = incoming?.message ?? update.message;
  const sender = incoming?.from ?? update.message?.from;
  if (!message || !sender) return;
  // Anonymous admins and channels post as the chat itself, so nobody can be
  // held to it: tell them, but only when they tried a command.
  if (update.message?.sender_chat !== undefined) {
    const command = parseTelegramCommand(update.message.text ?? "");
    const { type, id } = update.message.chat;
    if (
      command &&
      telegramChatTrust(env, type, id, sender.id) === "group" &&
      validTelegramWebhookSecret(env, secretHeader) &&
      isFreshTelegramMessage(update.message.date) &&
      consumeFastBudget("telegram:anonymous", 5, 60_000)
    )
      await sendTelegramMessage(env, id, replies.postAsYourself);
    return;
  }
  if (sender.is_bot) return;
  const actor = createTelegramActor(env, secretHeader, {
    updateId: update.update_id,
    actorId: sender.id,
    firstName: sender.first_name,
    chatId: message.chat.id,
    chatType: message.chat.type,
    source: incoming ? "callback" : "message",
    messageTimestamp: message.date,
  });
  if (!actor) return;
  await handleTelegramBotUpdate(env, actor, update);
}
