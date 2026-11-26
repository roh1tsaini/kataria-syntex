import type { Env } from "../env";
import { getDb } from "../lib/db";
import { normalizePhone } from "../lib/phone";
import { sendTelegramMessage } from "../lib/telegram";
import { issueOwnerEnrollment } from "./owner-login";
import { AuthFlowError } from "./errors";
import { parseTelegramCommand, type TelegramUpdate } from "./telegram-input";

/** Owner recovery credentials never enter the group or delegated-administrator path. */
export async function handleTelegramPrivateUpdate(
  env: Env,
  update: TelegramUpdate,
): Promise<void> {
  const message = update.message;
  const sender = message?.from;
  if (
    !message?.text ||
    !sender ||
    sender.is_bot ||
    message.sender_chat !== undefined ||
    message.chat.type !== "private" ||
    String(sender.id) !== env.TELEGRAM_ADMIN_ID ||
    String(message.chat.id) !== env.TELEGRAM_ADMIN_ID
  )
    return;
  const command = parseTelegramCommand(message.text);
  if (!command) return;
  const reply = (text: string) =>
    sendTelegramMessage(env, message.chat.id, text);
  if (command.name === "status") {
    await reply(
      "Bot reachable. Staff codes are available centrally and in the configured private group when the app/database is online. Management commands belong in that group; owner recovery stays here.",
    );
    return;
  }
  if (command.name !== "setup" && command.name !== "recover") {
    await reply(
      "Kataria Syntex owner access\n\n/setup MOBILE — Set up the original owner\n/recover — Replace a lost owner authenticator\n/status — Check the bot\n\nUse staff and role management commands in the configured private group. Owner recovery credentials are never shared there.",
    );
    return;
  }
  const phone =
    command.name === "setup" && /^[+()\d\s.-]{10,24}$/.test(command.argument)
      ? normalizePhone(command.argument)
      : undefined;
  if (
    (command.name === "setup" && !phone) ||
    (command.name === "recover" && command.argument)
  ) {
    await reply(
      "Use /setup followed by the original owner's mobile number, or /recover without other details for an existing owner authenticator.",
    );
    return;
  }
  try {
    const grant = await issueOwnerEnrollment(
      getDb(env),
      phone ?? undefined,
      command.name === "recover",
      {
        updateId: update.update_id,
        sentAt: message.date,
        actorId: String(sender.id),
      },
    );
    if (!grant) return;
    await reply(
      `Kataria Syntex owner ${grant.recovery ? "recovery" : "setup"}\nCode: ${grant.code}\nExpires in 5 minutes. Open owner setup in the app and enter this code with your mobile number. Never give this code to staff or another Telegram administrator. Your existing authenticator remains usable until replacement is confirmed.`,
    );
  } catch (error) {
    if (error instanceof AuthFlowError)
      await reply(
        "Could not begin owner setup. Use the original account's mobile number for initial setup, or /recover if its authenticator is configured. No authentication method was replaced.",
      );
    else {
      console.error("telegram_owner_command_failed");
      await reply(
        "Could not confirm owner setup. Check database connectivity and try again. No authenticator replacement is completed by this command alone.",
      );
    }
  }
}
