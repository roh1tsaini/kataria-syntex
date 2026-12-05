import { and, eq } from "drizzle-orm";
import { ZodError, json } from "zod";
import { MANAGEMENT_ACTION_LABELS } from "@kataria-syntex/shared/security-admin-core";
import { managementActionSchema } from "@kataria-syntex/shared/security-admin";
import type { Env } from "../env";
import { getDb, type Database } from "../lib/db";
import {
  telegramPendingActions,
  cancelTelegramPendingAction,
  readTelegramPendingAction,
  type TelegramActionInput,
} from "../db/telegram-admin";
import { answerTelegramCallback, editTelegramMessage } from "../lib/telegram";
import { consumeFastBudget } from "../lib/fast-budget";
import { recordDiagnostic } from "../lib/diagnostics";
import {
  createTelegramActor,
  authorizeTelegramAdmin,
  isTelegramPrimaryOwner,
} from "./telegram-authority";
import { managementRead } from "./management";
import { AuthFlowError, AuthorizationError } from "./errors";
import {
  botManagementActor,
  botReply,
  botStaff,
  botHelpText,
  BOT_MAIN_KEYBOARD,
  type BotContext,
} from "./telegram-bot-common";
import {
  botStaffList,
  botStaffDetails,
  botRoleList,
  botRoleDetails,
  botCodeList,
  botDeviceList,
  botAdminList,
  botEventList,
  botDiagnosticList,
} from "./telegram-bot-views";
import {
  botPrepareCommand,
  botCommandGuide,
  botStaffStatus,
  botResetStaff,
  botRevokeDevice,
  botAssignRole,
  botSetRolePermissions,
  botChangeAdmin,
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
          eq(telegramPendingActions.groupId, context.actor.groupId),
        ),
      )
      .limit(1)
  )[0];
  if (!row) throw new AuthorizationError();
  if (row.status !== "pending") {
    await botReply(
      context,
      row.status === "consumed"
        ? "This action was already completed. Use /staff, /roles or /events to check it."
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
  const action: TelegramActionInput = {
    kind: managementActionSchema.parse(row.actionKind),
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
    : `${MANAGEMENT_ACTION_LABELS[action.kind]}.\nCompleted by Telegram user ${context.actor.actorId}.\nUse /staff, /roles or /events to view the result.`;
  const edited = await editTelegramMessage(
    context.env,
    context.actor.groupId,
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
      "Bot reachable. Business database is responding. Staff and code management use the same database as the app.",
      BOT_MAIN_KEYBOARD,
    );
  } catch {
    await botReply(
      context,
      "Bot reachable. Business database access is unavailable. Staff changes and new sign-in codes need the database to respond. Existing group messages remain available.",
      BOT_MAIN_KEYBOARD,
    );
  }
}

async function command(
  context: BotContext,
  name: TelegramCommandName,
  argument: string,
  replyUserId?: number,
): Promise<void> {
  const primary = isTelegramPrimaryOwner(context.env, context.actor);
  if (name === "help" || name === "start") {
    const keyboard = primary
      ? [
          ...BOT_MAIN_KEYBOARD,
          [{ text: "Telegram administrators", callback_data: "menu:admins" }],
        ]
      : BOT_MAIN_KEYBOARD;
    await botReply(context, botHelpText(primary), keyboard);
    return;
  }
  if (name === "status") {
    await status(context);
    return;
  }
  if (name === "whoami") {
    await botReply(
      context,
      `Your Telegram ID: ${context.actor.actorId}\n${primary ? "Primary owner" : "Allowed Telegram administrator"}\nGroup ID: ${context.actor.groupId}`,
    );
    return;
  }
  if (name === "staff") {
    if (argument) await botStaffDetails(context, argument);
    else await botStaffList(context);
    return;
  }
  if (name === "roles") {
    await botRoleList(context);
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
        (await botStaff(context, argument)).id,
      );
    return;
  }
  if (name === "devices") {
    if (!argument) await botReply(context, botCommandGuide(name));
    else await botDeviceList(context, (await botStaff(context, argument)).id);
    return;
  }
  if (name === "admins") {
    await botAdminList(context);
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
  if (name === "setup" || name === "recover") {
    await botReply(
      context,
      "Owner setup and recovery are available only to the primary owner in their private chat with this bot.",
    );
    return;
  }
  if (!(await botPrepareCommand(context, name, argument, replyUserId)))
    await botReply(context, botHelpText(primary), BOT_MAIN_KEYBOARD);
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
  if (kind === "staff") {
    await botStaffDetails(context, callbackId(first));
    return;
  }
  if (kind === "staff-page") {
    await botStaffList(context, callbackId(first));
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
    await botStaffStatus(
      context,
      callbackId(first),
      kind === "enable" ? "active" : "disabled",
    );
    return;
  }
  if (kind === "reset") {
    await botResetStaff(context, callbackId(first));
    return;
  }
  if (kind === "revoke") {
    await botRevokeDevice(context, callbackId(first), callbackId(second));
    return;
  }
  if (kind === "roles-for") {
    await botRoleList(context, Number(second ?? "0"), callbackId(first));
    return;
  }
  if (kind === "role-page") {
    await botRoleList(context, Number(first ?? "0"));
    return;
  }
  if (kind === "role") {
    await botRoleDetails(context, callbackId(first));
    return;
  }
  if (kind === "a") {
    await botAssignRole(context, callbackId(first), callbackId(second));
    return;
  }
  if (kind === "edit-staff" || kind === "edit-role") {
    await botReply(
      context,
      `${botCommandGuide(kind === "edit-staff" ? "edit_staff" : "edit_role")}\n\nSelected record: ${callbackId(first)}`,
    );
    return;
  }
  if (kind === "role-all" || kind === "role-none") {
    await botSetRolePermissions(
      context,
      callbackId(first),
      kind === "role-all",
    );
    return;
  }
  if (kind === "admin-page") {
    await botAdminList(context, first);
    return;
  }
  if (kind === "remove-admin") {
    await botChangeAdmin(context, first ?? "", false);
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

/** Called only after the route verifies the webhook secret and parses a bounded update. */
export async function handleTelegramGroupUpdate(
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
    update.message?.sender_chat !== undefined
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
    if (incoming && String(message.chat.id) === env.TELEGRAM_GROUP_ID)
      await answerTelegramCallback(
        env,
        incoming.id,
        "This menu expired. Send /help for a fresh menu.",
      );
    return;
  }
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
  if (!incoming && !parsedCommand) return;
  let acknowledgement = Promise.resolve(false);
  let authorized = false;
  try {
    if (!isTelegramPrimaryOwner(env, actor))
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
      const replied = update.message?.reply_to_message?.from;
      await command(
        context,
        parsedCommand.name,
        parsedCommand.argument,
        replied && !replied.is_bot ? replied.id : undefined,
      );
    }
  } catch (error) {
    if (error instanceof AuthorizationError) {
      if (authorized)
        await botReply(
          context,
          `This action is not available for Telegram user ${actor.actorId}. Only the requesting person can confirm; only the primary owner can manage the bot allowlist and owner recovery.`,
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
            ? "That staff account, work role or device was not found. Check /staff or /roles."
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
      "Could not confirm this request. Check the current staff, roles or management history before retrying a change. Use /status to check database access.",
    );
  } finally {
    await acknowledgement;
  }
}
