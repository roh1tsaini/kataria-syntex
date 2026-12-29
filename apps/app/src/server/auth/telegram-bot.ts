/** Commands, guided flows and buttons for an actor the gateway has already verified. */
import { eq } from "drizzle-orm";
import { ZodError, json } from "zod";
import {
  cancelTelegramPendingAction,
  isTelegramActionKind,
  telegramPendingActions,
  type TelegramActionInput,
} from "../db/telegram-admin";
import type { Env } from "../env";
import { getDb, type Database } from "../lib/db";
import { recordDiagnostic } from "../lib/diagnostics";
import { consumeFastBudget } from "../lib/fast-budget";
import { tgJoin } from "../lib/telegram-html";
import { HistoryCursorError } from "../modules/history";
import { AuthFlowError, AuthorizationError } from "./errors";
import type { TelegramActor } from "./telegram-authority";
import {
  botExecuteAction,
  botRemoveDevice,
  botUserAction,
} from "./telegram-bot-actions";
import {
  BOT_HOME_ROW,
  botShow,
  botToast,
  botTrust,
  type BotContext,
} from "./telegram-bot-common";
import {
  cancelActiveDraft,
  clearDraftForPending,
  handleDraftCallback,
  handleDraftMessage,
  leaveDraft,
  startAccessDraftFlow,
  startAddStaffFlow,
  startEditFieldFlow,
  startFindPersonFlow,
  startSetupFlow,
} from "./telegram-bot-flows";
import {
  botDeviceList,
  botEditMenu,
  botHealth,
  botHistory,
  botMainMenu,
  botSignInRequests,
  botStart,
  botUserDetails,
  botUserList,
} from "./telegram-bot-views";
import {
  parseTelegramCommand,
  telegramExpandHash,
  telegramExpandId,
  type TelegramCommandName,
  type TelegramUpdate,
} from "./telegram-input";
import {
  doneMessage,
  failureMessage,
  replies,
  toasts,
} from "./telegram-messages";

function callbackId(value: string | undefined): string {
  const id = value ? telegramExpandId(value) : null;
  if (!id) throw new AuthFlowError("invalid_request");
  return id;
}

function callbackIndex(value: string | undefined): number {
  if (!value || !/^\d{1,4}$/.test(value))
    throw new AuthFlowError("invalid_request");
  return Number(value);
}

async function confirmAction(
  context: BotContext,
  nonce: string,
  cancel: boolean,
): Promise<void> {
  const row = (
    await context.db
      .select()
      .from(telegramPendingActions)
      .where(eq(telegramPendingActions.nonce, nonce))
      .limit(1)
  )[0];
  if (!row) {
    await botShow(context, replies.notFoundConfirm, [BOT_HOME_ROW]);
    return;
  }
  if (
    row.actorId !== context.actor.actorId ||
    row.chatId !== context.actor.chatId
  ) {
    await botToast(context, toasts.notYourConfirm, true);
    return;
  }
  if (row.status !== "pending") {
    await botShow(
      context,
      row.status === "consumed" ? replies.alreadyDone : replies.wasCancelled,
      [BOT_HOME_ROW],
    );
    return;
  }
  if (row.expiresAt <= new Date().toISOString()) {
    await clearDraftForPending(context, nonce);
    await botShow(context, replies.expired, [BOT_HOME_ROW]);
    return;
  }
  if (new TextEncoder().encode(row.payloadJson).byteLength > 8192)
    throw new AuthorizationError();
  if (!isTelegramActionKind(row.actionKind)) throw new AuthorizationError();
  const action: TelegramActionInput = {
    kind: row.actionKind,
    payload: json().parse(JSON.parse(row.payloadJson)),
  };
  if (cancel) {
    await context.db.transaction((tx) =>
      cancelTelegramPendingAction(tx, context.env, context.actor, {
        ...action,
        nonce,
      }),
    );
    await clearDraftForPending(context, nonce);
    await botShow(context, replies.cancelled, [BOT_HOME_ROW]);
    return;
  }
  try {
    const { label, note, keyboard } = await botExecuteAction(
      context,
      nonce,
      action,
    );
    await clearDraftForPending(context, nonce);
    await botShow(
      context,
      tgJoin([doneMessage(label, context.actor.firstName), note]),
      keyboard,
    );
  } catch (error) {
    if (
      action.kind === "developer.setup" &&
      error instanceof AuthFlowError &&
      error.code === "invalid_request"
    ) {
      await botShow(context, replies.setupRefused, [BOT_HOME_ROW]);
    } else {
      throw error;
    }
  }
}

async function command(
  context: BotContext,
  name: TelegramCommandName,
): Promise<void> {
  botTrust(context);
  switch (name) {
    case "start":
      await leaveDraft(context);
      return botStart(context);
    case "menu":
      await leaveDraft(context);
      return botMainMenu(context);
    case "setup":
      return startSetupFlow(context);
    case "cancel":
      return cancelActiveDraft(context);
  }
}

async function callback(context: BotContext, data: string): Promise<void> {
  const parts = data.split(":");
  // A button on an alert opens a new message, so the alert stays in the chat.
  if (parts[0] === "new") {
    parts.shift();
    context.editMessageId = undefined;
  }
  if (await handleDraftCallback(context, parts)) return;
  const [kind, first, second] = parts;
  // These either finish a confirmation or start a flow that replaces the draft.
  if (!["confirm", "cancel", "flow", "ef", "access"].includes(kind ?? ""))
    await leaveDraft(context);
  switch (kind) {
    case "confirm":
    case "cancel":
      return confirmAction(context, callbackId(first), kind === "cancel");
    case "menu": {
      switch (first) {
        case "main":
          return botMainMenu(context);
        case "users":
          return botUserList(context);
        case "codes":
          return botSignInRequests(context);
        case "history":
          return botHistory(context);
        case "health":
          return botHealth(context);
      }
      break;
    }
    case "flow": {
      switch (first) {
        case "setup":
          return startSetupFlow(context);
        case "add":
          return startAddStaffFlow(context);
        case "find":
          return startFindPersonFlow(context);
      }
      break;
    }
    case "users":
      return botUserDetails(context, callbackId(first));
    case "users-page":
      return botUserList(context, callbackIndex(first));
    case "edit":
      return botEditMenu(context, callbackId(first));
    case "ef": {
      if (second !== "name" && second !== "phone" && second !== "email") break;
      return startEditFieldFlow(context, callbackId(first), second);
    }
    case "access":
      return startAccessDraftFlow(context, callbackId(first));
    case "block":
    case "unblock":
    case "reset":
    case "code":
    case "admin":
    case "staff":
      return botUserAction(context, kind, callbackId(first));
    case "devices":
      return botDeviceList(
        context,
        callbackId(first),
        second ? callbackIndex(second) : 0,
      );
    case "revoke":
      return botRemoveDevice(context, callbackId(first), callbackId(second));
    case "code-page":
      return botSignInRequests(context, { cursor: callbackId(first) });
    case "history":
      return botHistory(context, first);
    case "logs": {
      const id = first ? telegramExpandHash(first) : null;
      if (!id) break;
      return botHealth(context, id);
    }
  }
  throw new AuthFlowError("invalid_request");
}

export async function handleTelegramBotUpdate(
  env: Env,
  actor: TelegramActor,
  update: TelegramUpdate,
): Promise<void> {
  const incoming = update.callback_query;
  const message = incoming?.message ?? update.message;
  if (!message) return;
  const typedMessage = incoming ? undefined : update.message;
  const text = typedMessage?.text;
  const parsed = text ? parseTelegramCommand(text) : null;
  let db: Database | undefined;
  const context: BotContext = {
    env,
    actor,
    source: incoming ? "callback" : "message",
    editMessageId: incoming ? message.message_id : undefined,
    callbackId: incoming?.id,
    callbackAnswered: false,
    get db() {
      db ??= getDb(env);
      return db;
    },
  };
  try {
    if (!consumeFastBudget(`telegram:${actor.actorId}`, 60, 60_000)) {
      if (incoming) await botToast(context, toasts.tooFast);
      return;
    }
    if (incoming) {
      if (incoming.data) await callback(context, incoming.data);
      return;
    }
    if (parsed) {
      await command(context, parsed.name);
      return;
    }
    if (!typedMessage) return;
    if (typedMessage.text || typedMessage.contact) {
      // In the trusted group (privacy mode ON), only replies to the bot's own
      // question message can advance a draft; ordinary messages skip the DB.
      const mayBeDraftAnswer =
        actor.trust === "developer" ||
        Boolean(typedMessage.reply_to_message?.message_id);
      if (mayBeDraftAnswer) {
        let handled = false;
        try {
          handled = await handleDraftMessage(context, typedMessage);
        } catch (error) {
          if (
            error instanceof AuthorizationError ||
            error instanceof AuthFlowError ||
            error instanceof ZodError
          ) {
            throw error;
          }
          // When TiDB is unreachable: keep ordinary group talk silent, and let
          // the developer's private chat still get a helpful menu.
          if (actor.trust === "developer") {
            await botShow(context, replies.dbDown, [
              [{ text: "💚 App health", callback_data: "menu:health" }],
              BOT_HOME_ROW,
            ]);
            return;
          }
          throw error;
        }
        if (handled) return;
      }
    }
    // Ordinary group talk stays ignored. Private chat falls back to Main menu.
    if (actor.trust === "developer" && text) {
      await botMainMenu(context);
    }
  } catch (error) {
    if (error instanceof AuthorizationError) {
      await botShow(context, replies.notAllowed, [BOT_HOME_ROW]);
      return;
    }
    if (
      error instanceof ZodError ||
      error instanceof AuthFlowError ||
      error instanceof HistoryCursorError
    ) {
      const explanation = failureMessage(
        error instanceof AuthFlowError ? error.code : "invalid_request",
      );
      await botShow(context, explanation, [BOT_HOME_ROW]);
      return;
    }
    console.error("telegram_management_failed");
    await recordDiagnostic(env.DIAGNOSTICS_DB, {
      code: "server_error",
      category: "server",
      platform: "server",
      route: "/auth",
    });
    await botShow(context, replies.uncertain, [BOT_HOME_ROW]);
  } finally {
    if (incoming) await botToast(context);
  }
}
