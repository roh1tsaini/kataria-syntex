import type { Env } from "../env";
import { getDb } from "../lib/db";
import { normalizePhone } from "../lib/phone";
import { answerTelegramCallback, sendTelegramMessage } from "../lib/telegram";
import { startOwnerSetup } from "./owner-access";
import { AuthFlowError } from "./errors";
import {
  authorizeTelegramAdmin,
  createTelegramActor,
  isTelegramPrimaryOwner,
  type TelegramActor,
} from "./telegram-authority";
import { handleTelegramBotUpdate } from "./telegram-bot";
import { parseTelegramCommand, type TelegramUpdate } from "./telegram-input";

/**
 * Private-chat gateway for every bot command. The configured group chat is
 * staff-code and alert delivery only and grants no command authority, so all
 * commands run here, in the sender's own private chat, after the webhook
 * secret, sender-numeric-ID==chat-ID and freshness checks. Only /setup is
 * owner-specific; everything else delegates to the shared bot handler, which
 * enforces the primary-owner / allowlisted-administrator ACL.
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
  const command = update.message?.text
    ? parseTelegramCommand(update.message.text)
    : null;
  if (command?.name === "setup" && update.message) {
    await ownerSetup(env, actor, command.argument, {
      chatId: update.message.chat.id,
      sentAt: update.message.date,
      updateId: update.update_id,
    });
    return;
  }
  await handleTelegramBotUpdate(env, actor, update);
}

const SETUP_PHONE_PATTERN = /^[+()\d\s.-]{10,24}$/;

/**
 * Minimal primary-owner setup on an empty database: binds a pending owner
 * account to the given mobile and sends a personal code to this private chat.
 * No authenticator is enrolled and no recovery variant exists.
 */
async function ownerSetup(
  env: Env,
  actor: TelegramActor,
  argument: string,
  source: { chatId: number; sentAt: number; updateId: number },
): Promise<void> {
  const reply = (text: string) => sendTelegramMessage(env, source.chatId, text);
  if (!isTelegramPrimaryOwner(env, actor)) {
    // Strangers get silence, exactly like every other command path; enabled
    // allowlisted administrators get an explicit denial.
    try {
      await authorizeTelegramAdmin(getDb(env), env, actor);
    } catch {
      return;
    }
    await reply("Only the primary owner can run /setup in this private chat.");
    return;
  }
  const phone = SETUP_PHONE_PATTERN.test(argument)
    ? normalizePhone(argument)
    : null;
  if (!phone) {
    await reply(
      "Use /setup followed by the owner's mobile number, for example /setup +919876543210.",
    );
    return;
  }
  try {
    const grant = await startOwnerSetup(getDb(env), phone, {
      updateId: source.updateId,
      sentAt: source.sentAt,
      actorId: actor.actorId,
    });
    if (!grant) return;
    await reply(
      `Threads owner setup\nCode: ${grant.code}\nExpires in 5 minutes. Open the app and enter this code with your mobile number to finish owner setup. This code was sent only to this private chat; never share it with staff or another Telegram administrator.`,
    );
  } catch (error) {
    if (error instanceof AuthFlowError)
      await reply(
        "Could not begin owner setup. /setup runs only on an empty database with the owner's mobile number. No account was changed.",
      );
    else {
      console.error("telegram_owner_command_failed");
      await reply(
        "Could not confirm owner setup. Check database connectivity and try again. No account was changed.",
      );
    }
  }
}
