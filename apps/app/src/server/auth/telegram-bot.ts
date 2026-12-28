/** Commands and buttons for an actor the gateway has already verified. */
import { and, eq } from "drizzle-orm";
import { ZodError, json } from "zod";
import {
  telegramPendingActions,
  cancelTelegramPendingAction,
  isTelegramActionKind,
  type TelegramActionInput,
} from "../db/telegram-admin";
import type { Env } from "../env";
import { getDb, type Database } from "../lib/db";
import { recordDiagnostic } from "../lib/diagnostics";
import { consumeFastBudget } from "../lib/fast-budget";
import {
  answerTelegramCallback,
  editTelegramMessage,
  type TelegramInlineButton,
} from "../lib/telegram";
import { tg, tgJoin, type Markup } from "../lib/telegram-html";
import { HistoryCursorError } from "../modules/history";
import { AuthFlowError, AuthorizationError } from "./errors";
import type { TelegramActor } from "./telegram-authority";
import {
  botExecuteAction,
  botPrepareCommand,
  botRemoveDevice,
  botSetDeleting,
  botSetLevel,
  botUserAction,
} from "./telegram-bot-actions";
import {
  BOT_MAIN_KEYBOARD,
  botPerson,
  botReply,
  botTrust,
  type BotContext,
} from "./telegram-bot-common";
import {
  botAccess,
  botAreaLevels,
  botDeviceList,
  botHistory,
  botLogs,
  botSignInRequests,
  botStatus,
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
  commandGuide,
  doneMessage,
  failureMessage,
  helpMessage,
  replies,
  toasts,
  whoamiMessage,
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

/** Replaces the confirmation with its result, or sends it if it cannot. */
async function finish(
  context: BotContext,
  messageId: number,
  message: Markup,
  keyboard: TelegramInlineButton[][],
) {
  const edited = await editTelegramMessage(
    context.env,
    context.actor.chatId,
    messageId,
    message,
    keyboard,
  );
  if (!edited) await botReply(context, message, keyboard);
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
  if (!row) {
    await botReply(context, replies.notYours);
    return;
  }
  if (row.status !== "pending") {
    await botReply(
      context,
      row.status === "consumed" ? replies.alreadyDone : replies.wasCancelled,
    );
    return;
  }
  if (row.expiresAt <= new Date().toISOString()) {
    await botReply(context, replies.expired);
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
    await finish(context, messageId, replies.cancelled, []);
    return;
  }
  try {
    const { label, note, keyboard } = await botExecuteAction(
      context,
      nonce,
      action,
    );
    await finish(
      context,
      messageId,
      tgJoin([doneMessage(label, context.actor.firstName), note]),
      keyboard,
    );
  } catch (error) {
    if (
      action.kind === "developer.setup" &&
      error instanceof AuthFlowError &&
      error.code === "invalid_request"
    )
      await botReply(context, replies.setupRefused);
    else throw error;
  }
}

async function command(
  context: BotContext,
  name: TelegramCommandName,
  argument: string,
): Promise<void> {
  const trust = botTrust(context);
  switch (name) {
    case "start":
    case "help":
      return botReply(context, helpMessage(trust), BOT_MAIN_KEYBOARD);
    case "status":
      return botStatus(context);
    case "whoami":
      return botReply(context, whoamiMessage(context.actor.actorId, trust));
    case "users":
      return argument
        ? botUserDetails(context, argument)
        : botUserList(context);
    case "codes":
      return botSignInRequests(context);
    case "history":
      return botHistory(context);
    case "logs":
      return botLogs(context);
    case "devices":
      return argument
        ? botDeviceList(context, argument)
        : botReply(context, commandGuide(name));
    default:
      if (!(await botPrepareCommand(context, name, argument)))
        await botReply(context, helpMessage(trust), BOT_MAIN_KEYBOARD);
  }
}

/** A command line with the current details, ready to copy, change and send. */
async function editTemplate(context: BotContext, userId: string) {
  const person = await botPerson(context, userId, "details");
  const field = (value: string | null) =>
    value ? value.replace(/[\\|]/g, "\\$&") : "-";
  await botReply(
    context,
    tgJoin([
      commandGuide("edit_user"),
      tg``,
      tg`Tap to copy, change what you need and send:`,
      tg`<code>/edit_user ${person.id} | ${field(person.name)} | ${field(person.phone)} | ${field(person.email)}</code>`,
    ]),
  );
}

async function callback(
  context: BotContext,
  data: string,
  messageId: number,
): Promise<void> {
  const [kind, first, second, third] = data.split(":");
  switch (kind) {
    case "confirm":
    case "cancel":
      return confirmAction(
        context,
        callbackId(first),
        kind === "cancel",
        messageId,
      );
    case "menu":
    case "guide": {
      const parsed = parseTelegramCommand(`/${first ?? "help"}`);
      if (!parsed) break;
      return kind === "menu"
        ? command(context, parsed.name, "")
        : botReply(context, commandGuide(parsed.name));
    }
    case "users":
      return botUserDetails(context, callbackId(first));
    case "users-page":
      return botUserList(context, callbackIndex(first));
    case "edit-user":
      return editTemplate(context, callbackId(first));
    case "block":
    case "unblock":
    case "reset":
    case "code":
    case "admin":
    case "staff":
      return botUserAction(context, kind, callbackId(first));
    case "access":
      return botAccess(context, callbackId(first));
    case "area":
      return botAreaLevels(context, callbackId(first), callbackIndex(second));
    case "set":
      return botSetLevel(
        context,
        callbackId(first),
        callbackIndex(second),
        callbackIndex(third),
      );
    case "del":
      return botSetDeleting(context, callbackId(first), second === "1");
    case "devices":
      return botDeviceList(
        context,
        callbackId(first),
        second ? callbackIndex(second) : 0,
      );
    case "revoke":
      return botRemoveDevice(context, callbackId(first), callbackId(second));
    case "codes-for":
      return botSignInRequests(context, { userId: callbackId(first) });
    case "code-page":
      return botSignInRequests(context, { cursor: callbackId(first) });
    case "history":
      return botHistory(context, first);
    case "logs": {
      const id = first ? telegramExpandHash(first) : null;
      if (!id) break;
      return botLogs(context, id);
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
  const text = incoming ? undefined : update.message?.text;
  const parsed = text ? parseTelegramCommand(text) : null;
  // The group is heard only on known commands and buttons; ordinary talk is
  // ignored. The developer's own chat answers any text with help.
  if (!incoming && !parsed && !(actor.trust === "developer" && text)) return;
  let db: Database | undefined;
  const context: BotContext = {
    env,
    actor,
    get db() {
      db ??= getDb(env);
      return db;
    },
  };
  let acknowledgement = Promise.resolve(false);
  try {
    if (!consumeFastBudget(`telegram:${actor.actorId}`, 60, 60_000)) {
      if (incoming)
        await answerTelegramCallback(env, incoming.id, toasts.tooFast);
      return;
    }
    if (incoming) {
      acknowledgement = answerTelegramCallback(env, incoming.id);
      if (incoming.data)
        await callback(context, incoming.data, message.message_id);
    } else if (parsed) {
      await command(context, parsed.name, parsed.argument);
    } else {
      await command(context, "help", "");
    }
  } catch (error) {
    if (error instanceof AuthorizationError) {
      await botReply(context, replies.notAllowed);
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
      await botReply(
        context,
        parsed
          ? tgJoin([explanation, tg``, commandGuide(parsed.name)])
          : explanation,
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
    await botReply(context, replies.uncertain);
  } finally {
    await acknowledgement;
  }
}
