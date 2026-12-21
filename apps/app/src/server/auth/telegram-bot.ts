import { and, eq } from "drizzle-orm";
import { ZodError, json } from "zod";
import type { Env } from "../env";
import { getDb, type Database } from "../lib/db";
import {
  telegramPendingActions,
  cancelTelegramPendingAction,
  isTelegramActionKind,
  readTelegramPendingAction,
  type TelegramActionInput,
} from "../db/telegram-admin";
import { answerTelegramCallback, editTelegramMessage } from "../lib/telegram";
import { consumeFastBudget } from "../lib/fast-budget";
import { recordDiagnostic } from "../lib/diagnostics";
import {
  authorizeTelegramAdmin,
  isTelegramPrimaryOwner,
  type TelegramActor,
} from "./telegram-authority";
import { managementRead } from "./management";
import { AuthFlowError, AuthorizationError } from "./errors";
import {
  botManagementActor,
  botReply,
  botUser,
  botHelpText,
  BOT_MAIN_KEYBOARD,
  type BotContext,
} from "./telegram-bot-common";
import {
  botUserList,
  botUserDetails,
  botCodeList,
  botDeviceList,
  botEventList,
  botDiagnosticList,
  TELEGRAM_ACTION_LABELS,
} from "./telegram-bot-views";
import {
  botPrepareCommand,
  botCommandGuide,
  botUserStatus,
  botResetUser,
  botRevokeDevice,
  botExecuteAction,
} from "./telegram-bot-actions";
import {
  parseTelegramCommand,
  telegramExpandId,
  telegramExpandHash,
  type TelegramUpdate,
  type TelegramCommandName,
} from "./telegram-input";

function callbackId(value: string | undefined): string {
  const id = value ? telegramExpandId(value) : null;
  if (!id) throw new AuthFlowError("invalid_request");
  return id;
}

async function confirmAction(
  context: BotContext,
  nonce: string,
  cancel: boolean,
  messageId: number,
): Promise<void> {
  const row = (
    await context.db
      .select()
      .from(telegramPendingActions)
      .where(
        and(
          eq(telegramPendingActions.nonce, nonce),
          eq(telegramPendingActions.actorId, context.actor.actorId),
          eq(telegramPendingActions.chatId, context.actor.chatId),
        ),
      )
      .limit(1)
  )[0];
  if (!row) throw new AuthorizationError();
  if (row.status !== "pending") {
    await botReply(
      context,
      row.status === "consumed"
        ? "This action was already completed. Use /users, /codes or /events to check it."
        : "This action was cancelled.",
    );
    return;
  }
  if (row.expiresAt <= new Date().toISOString()) {
    await botReply(
      context,
      "This confirmation expired. Prepare the action again to review its current details.",
    );
    return;
  }
  if (new TextEncoder().encode(row.payloadJson).byteLength > 8192)
    throw new AuthorizationError();
  if (!isTelegramActionKind(row.actionKind)) throw new AuthorizationError();
  const action: TelegramActionInput = {
    kind: row.actionKind,
    payload: json().parse(JSON.parse(row.payloadJson)),
  };
  const expected = { ...action, nonce };
  await readTelegramPendingAction(
    context.db,
    context.env,
    context.actor,
    expected,
  );
  if (cancel)
    await context.db.transaction((tx) =>
      cancelTelegramPendingAction(tx, context.env, context.actor, expected),
    );
  else await botExecuteAction(context, nonce, action);
  const text = cancel
    ? "Cancelled. No management change was made."
    : `${TELEGRAM_ACTION_LABELS[action.kind]}.\nCompleted by Telegram user ${context.actor.actorId}.\nUse /users, /codes or /events to view the result.`;
  const edited = await editTelegramMessage(
    context.env,
    context.actor.chatId,
    messageId,
    text,
    [],
  );
  if (!edited) await botReply(context, text);
}

async function status(context: BotContext): Promise<void> {
  try {
    await managementRead(
      context.db,
      botManagementActor(context),
      async () => undefined,
    );
    await botReply(
      context,
      "Bot reachable. Business database is responding. User and code management use the same database as the app.",
      BOT_MAIN_KEYBOARD,
    );
  } catch {
    await botReply(
      context,
      "Bot reachable. Business database access is unavailable. User changes and new sign-in codes need the database to respond.",
      BOT_MAIN_KEYBOARD,
    );
  }
}

async function command(
  context: BotContext,
  name: TelegramCommandName,
  argument: string,
): Promise<void> {
  const primary = isTelegramPrimaryOwner(context.env, context.actor);
  if (name === "help" || name === "start") {
    await botReply(context, botHelpText(), BOT_MAIN_KEYBOARD);
    return;
  }
  if (name === "status") {
    await status(context);
    return;
  }
  if (name === "whoami") {
    await botReply(
      context,
      `Your Telegram ID: ${context.actor.actorId}\n${primary ? "Primary owner" : "Not the primary owner"}\nPrivate chat with this bot. Commands run only here; the group chat receives sign-in codes and alerts and grants no command authority.`,
    );
    return;
  }
  if (name === "users") {
    if (argument) await botUserDetails(context, argument);
    else await botUserList(context);
    return;
  }
  if (name === "codes") {
    await botCodeList(context);
    return;
  }
  if (name === "code") {
    if (!argument) await botReply(context, botCommandGuide(name));
    else
      await botCodeList(
        context,
        undefined,
        (await botUser(context, argument)).id,
      );
    return;
  }
  if (name === "devices") {
    if (!argument) await botReply(context, botCommandGuide(name));
    else await botDeviceList(context, (await botUser(context, argument)).id);
    return;
  }
  if (name === "events") {
    await botEventList(context);
    return;
  }
  if (name === "logs") {
    await botDiagnosticList(context);
    return;
  }
  if (!(await botPrepareCommand(context, name, argument)))
    await botReply(context, botHelpText(), BOT_MAIN_KEYBOARD);
}

async function callback(
  context: BotContext,
  data: string,
  messageId: number,
): Promise<void> {
  const [kind, first, second] = data.split(":");
  if (kind === "confirm" || kind === "cancel") {
    await confirmAction(
      context,
      callbackId(first),
      kind === "cancel",
      messageId,
    );
    return;
  }
  if (kind === "menu") {
    const parsed = parseTelegramCommand(`/${first ?? "help"}`);
    if (parsed) await command(context, parsed.name, "");
    return;
  }
  if (kind === "guide") {
    const parsed = parseTelegramCommand(`/${first ?? "help"}`);
    if (parsed) await botReply(context, botCommandGuide(parsed.name));
    return;
  }
  if (kind === "users") {
    await botUserDetails(context, callbackId(first));
    return;
  }
  if (kind === "users-page") {
    await botUserList(context, callbackId(first));
    return;
  }
  if (kind === "code-page") {
    await botCodeList(context, callbackId(first));
    return;
  }
  if (kind === "codes-for") {
    await botCodeList(context, undefined, callbackId(first));
    return;
  }
  if (kind === "devices") {
    await botDeviceList(
      context,
      callbackId(first),
      second ? callbackId(second) : undefined,
    );
    return;
  }
  if (kind === "disable" || kind === "enable") {
    await botUserStatus(
      context,
      callbackId(first),
      kind === "enable" ? "active" : "disabled",
    );
    return;
  }
  if (kind === "reset") {
    await botResetUser(context, callbackId(first));
    return;
  }
  if (kind === "revoke") {
    await botRevokeDevice(context, callbackId(first), callbackId(second));
    return;
  }
  if (kind === "edit-user") {
    await botReply(
      context,
      `${botCommandGuide("edit_user")}\n\nSelected user ID: ${callbackId(first)}`,
    );
    return;
  }
  if (kind === "events") {
    await botEventList(context, first);
    return;
  }
  if (kind === "logs") {
    const id = first ? telegramExpandHash(first) : null;
    if (!id) throw new AuthFlowError("invalid_request");
    await botDiagnosticList(context, id);
    return;
  }
  throw new AuthFlowError("invalid_request");
}

/**
 * Runs the shared bot commands and buttons for an already-verified private-chat
 * actor (the caller checked the webhook secret, sender==chat and freshness).
 * Only the configured TELEGRAM_ADMIN_ID is authorized here; group chats never
 * reach this handler because they grant no command authority.
 */
export async function handleTelegramBotUpdate(
  env: Env,
  actor: TelegramActor,
  update: TelegramUpdate,
): Promise<void> {
  const incoming = update.callback_query;
  const message = incoming?.message ?? update.message;
  const sender = incoming?.from ?? update.message?.from;
  if (!message || !sender || sender.is_bot) return;
  let db: Database | undefined;
  const context: BotContext = {
    env,
    actor,
    get db() {
      db ??= getDb(env);
      return db;
    },
  };
  const parsedCommand = update.message?.text
    ? parseTelegramCommand(update.message.text)
    : null;
  if (!incoming && !parsedCommand && !update.message?.text) return;
  let acknowledgement = Promise.resolve(false);
  let authorized = false;
  try {
    await authorizeTelegramAdmin(context.db, env, actor);
    authorized = true;
    if (!consumeFastBudget(`telegram:${actor.actorId}`, 60, 60_000)) {
      if (incoming)
        await answerTelegramCallback(
          env,
          incoming.id,
          "Too many requests. Try again shortly.",
        );
      return;
    }
    if (incoming) {
      acknowledgement = answerTelegramCallback(env, incoming.id);
      if (incoming.data)
        await callback(context, incoming.data, message.message_id);
    } else if (parsedCommand) {
      await command(context, parsedCommand.name, parsedCommand.argument);
    } else {
      await command(context, "help", "");
    }
  } catch (error) {
    if (error instanceof AuthorizationError) {
      if (authorized)
        await botReply(
          context,
          `This action is not available for Telegram user ${actor.actorId}. Only the requesting person can confirm; only the configured owner can manage users.`,
        );
      else if (incoming)
        await answerTelegramCallback(
          env,
          incoming.id,
          "No command authority or this action is no longer available.",
        );
      return;
    }
    if (error instanceof ZodError || error instanceof AuthFlowError) {
      const explanation =
        error instanceof AuthFlowError && error.code === "operation_conflict"
          ? "The record changed. Reload its current details and prepare the action again."
          : error instanceof AuthFlowError && error.code === "not_found"
            ? "That user or device was not found. Check /users."
            : error instanceof AuthFlowError &&
                error.code === "invalid_identifier"
              ? "Enter a valid mobile number or email address."
              : error instanceof AuthFlowError &&
                  error.code === "auth_not_ready"
                ? "Run /setup MOBILE first. Add users only after owner setup."
                : "Check the command fields and try again.";
      await botReply(
        context,
        `${explanation}${parsedCommand ? `\n\n${botCommandGuide(parsedCommand.name)}` : ""}`,
      );
      return;
    }
    console.error("telegram_management_failed");
    await recordDiagnostic(env.DIAGNOSTICS_DB, {
      code: "server_error",
      category: "server",
      platform: "server",
      route: "/auth",
    });
    await botReply(
      context,
      "Could not confirm this request. Check the current users or management history before retrying a change. Use /status to check database access.",
    );
  } finally {
    await acknowledgement;
  }
}
