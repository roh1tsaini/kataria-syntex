import type { Env } from "../env";
import { readBoundedJson } from "./http-json";
import type { Markup } from "./telegram-html";
import { isRecord } from "./validate";

const API = "https://api.telegram.org";
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_MESSAGE_LENGTH = 4096;
const MAX_CALLBACK_TEXT_LENGTH = 200;
const MAX_CALLBACK_QUERY_ID_BYTES = 256;
const MAX_BUTTON_TEXT_BYTES = 128;
const MAX_MESSAGE_ID = 2_147_483_647;
const MESSAGE_NOT_MODIFIED = Symbol("message_not_modified");

type TelegramMethod = "sendMessage" | "editMessageText" | "answerCallbackQuery";

export type TelegramInlineButton = {
  text: string;
  callback_data: string;
};

export type TelegramReplyButton = {
  text: string;
  request_contact?: boolean;
};

export type TelegramReplyMarkup =
  | TelegramInlineButton[][]
  | { type: "force_reply"; selective: true; placeholder?: string }
  | {
      type: "reply_keyboard";
      keyboard: TelegramReplyButton[][];
      oneTime?: boolean;
    }
  | { type: "remove_keyboard" };

class TelegramSendError extends Error {}

const utf8 = new TextEncoder();

function isValidBotToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    /^[A-Za-z0-9:_-]+$/.test(value)
  );
}

function isValidChatId(value: unknown): value is number | string {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value !== 0;
  }
  if (typeof value !== "string") return false;
  if (/^-?\d{1,16}$/.test(value)) return !/^-?0+$/.test(value);
  return /^@[A-Za-z0-9_]{5,32}$/.test(value);
}

function isValidMessageText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_MESSAGE_LENGTH
  );
}

function isValidMessageId(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_MESSAGE_ID
  );
}

function isValidKeyboard(value: unknown): value is TelegramInlineButton[][] {
  if (!Array.isArray(value) || value.length > 20) return false;
  let buttonCount = 0;
  for (const row of value) {
    if (!Array.isArray(row) || row.length === 0 || row.length > 8) return false;
    buttonCount += row.length;
    if (buttonCount > 100) return false;
    for (const button of row) {
      if (!isRecord(button)) return false;
      const buttonTextBytes =
        typeof button.text === "string"
          ? utf8.encode(button.text).byteLength
          : 0;
      const callbackDataBytes =
        typeof button.callback_data === "string"
          ? utf8.encode(button.callback_data).byteLength
          : 0;
      if (
        typeof button.text !== "string" ||
        button.text.length === 0 ||
        buttonTextBytes > MAX_BUTTON_TEXT_BYTES ||
        typeof button.callback_data !== "string" ||
        callbackDataBytes === 0 ||
        callbackDataBytes > 64
      ) {
        return false;
      }
    }
  }
  return true;
}

function isValidReplyKeyboard(value: TelegramReplyButton[][]): boolean {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8)
    return false;
  for (const row of value) {
    if (!Array.isArray(row) || row.length === 0 || row.length > 4) return false;
    for (const button of row) {
      if (
        typeof button.text !== "string" ||
        button.text.length === 0 ||
        utf8.encode(button.text).byteLength > MAX_BUTTON_TEXT_BYTES
      )
        return false;
    }
  }
  return true;
}

function serializeReplyMarkup(
  markup: TelegramReplyMarkup,
): Record<string, unknown> | null {
  if (Array.isArray(markup)) {
    if (!isValidKeyboard(markup)) return null;
    return {
      inline_keyboard: markup.map((row) =>
        row.map(({ text: label, callback_data }) => ({
          text: label,
          callback_data,
        })),
      ),
    };
  }
  switch (markup.type) {
    case "force_reply":
      return {
        force_reply: true,
        selective: markup.selective,
        ...(markup.placeholder
          ? { input_field_placeholder: markup.placeholder.slice(0, 64) }
          : {}),
      };
    case "reply_keyboard":
      if (!isValidReplyKeyboard(markup.keyboard)) return null;
      return {
        keyboard: markup.keyboard.map((row) =>
          row.map((button) => ({
            text: button.text,
            ...(button.request_contact ? { request_contact: true } : {}),
          })),
        ),
        resize_keyboard: true,
        one_time_keyboard: markup.oneTime ?? true,
      };
    case "remove_keyboard":
      return { remove_keyboard: true };
  }
}

function makeMessagePayload(
  chatId: number | string,
  text: string,
  replyMarkup?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(replyMarkup === undefined ? {} : { reply_markup: replyMarkup }),
  };
}

function telegramErrorCode(value: unknown): string {
  if (
    typeof value === "object" &&
    value !== null &&
    "error_code" in value &&
    typeof value.error_code === "number" &&
    Number.isInteger(value.error_code)
  ) {
    return `telegram_api_${value.error_code}`;
  }
  return "telegram_api_error";
}

function isMessageNotModified(body: unknown): boolean {
  return (
    isRecord(body) &&
    body.ok === false &&
    body.error_code === 400 &&
    typeof body.description === "string" &&
    /message is not modified/i.test(body.description)
  );
}

async function postTelegramMethod(
  token: string,
  method: TelegramMethod,
  payload: Record<string, unknown>,
): Promise<unknown> {
  if (!isValidBotToken(token)) {
    throw new TelegramSendError("telegram_invalid_configuration");
  }
  let response: Response;
  try {
    response = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      // Workers reject "error"; a redirect answer fails the ok check below.
      redirect: "manual",
    });
  } catch {
    throw new TelegramSendError("telegram_network_error");
  }

  if (!response.ok) {
    if (method === "editMessageText" && response.status === 400) {
      const errorBody = await readBoundedJson(response).catch(() => null);
      if (isMessageNotModified(errorBody)) return MESSAGE_NOT_MODIFIED;
    } else {
      await response.body?.cancel().catch(() => undefined);
    }
    throw new TelegramSendError(`telegram_http_${response.status}`);
  }
  let result: unknown;
  try {
    result = await readBoundedJson(response);
  } catch {
    throw new TelegramSendError("telegram_response_invalid");
  }
  if (!isRecord(result) || result.ok !== true) {
    if (method === "editMessageText" && isMessageNotModified(result))
      return MESSAGE_NOT_MODIFIED;
    throw new TelegramSendError(telegramErrorCode(result));
  }
  return result.result;
}

/** Sends a message and returns the provider-assigned message identifier. */
export async function sendTelegramMessage(
  env: { TELEGRAM_BOT_TOKEN?: string },
  chatId: number | string,
  message: Markup,
  replyMarkup?: TelegramReplyMarkup,
): Promise<{ messageId: number } | null> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const text = message.html;
  const serialized =
    replyMarkup === undefined ? undefined : serializeReplyMarkup(replyMarkup);
  if (
    !isValidBotToken(token) ||
    !isValidChatId(chatId) ||
    !isValidMessageText(text) ||
    (replyMarkup !== undefined && serialized === null)
  ) {
    return null;
  }
  try {
    const result = await postTelegramMethod(
      token,
      "sendMessage",
      makeMessagePayload(chatId, text, serialized ?? undefined),
    );
    if (!isRecord(result) || !isValidMessageId(result.message_id)) return null;
    return { messageId: result.message_id };
  } catch {
    return null;
  }
}

/** Edits a message and its optional inline keyboard. "Not modified" counts as success. */
export async function editTelegramMessage(
  env: { TELEGRAM_BOT_TOKEN?: string },
  chatId: number | string,
  messageId: number,
  message: Markup,
  keyboard?: TelegramInlineButton[][],
): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const text = message.html;
  if (
    !isValidBotToken(token) ||
    !isValidChatId(chatId) ||
    !isValidMessageId(messageId) ||
    !isValidMessageText(text) ||
    (keyboard !== undefined && !isValidKeyboard(keyboard))
  ) {
    return false;
  }
  const serialized =
    keyboard === undefined ? undefined : serializeReplyMarkup(keyboard);
  if (keyboard !== undefined && serialized === null) return false;
  try {
    const result = await postTelegramMethod(token, "editMessageText", {
      ...makeMessagePayload(chatId, text, serialized ?? undefined),
      message_id: messageId,
    });
    return (
      result === MESSAGE_NOT_MODIFIED ||
      result === true ||
      (isRecord(result) && isValidMessageId(result.message_id))
    );
  } catch {
    return false;
  }
}

/** Answers an inline keyboard callback query without exposing provider errors. */
export async function answerTelegramCallback(
  env: { TELEGRAM_BOT_TOKEN?: string },
  callbackId: string,
  text?: string,
  showAlert = false,
): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (
    !isValidBotToken(token) ||
    typeof callbackId !== "string" ||
    callbackId.length === 0 ||
    utf8.encode(callbackId).byteLength > MAX_CALLBACK_QUERY_ID_BYTES ||
    (text !== undefined &&
      (typeof text !== "string" || text.length > MAX_CALLBACK_TEXT_LENGTH))
  ) {
    return false;
  }
  try {
    const result = await postTelegramMethod(token, "answerCallbackQuery", {
      callback_query_id: callbackId,
      ...(text === undefined ? {} : { text }),
      ...(showAlert ? { show_alert: true } : {}),
    });
    return result === true;
  } catch {
    return false;
  }
}

/**
 * A message to one configured chat. Returns a real delivery result; never logs
 * the bot URL, message text, codes or credentials.
 */
async function sendToChat(
  env: { TELEGRAM_BOT_TOKEN?: string },
  chatId: string,
  message: Markup,
  failure: string,
  keyboard?: TelegramInlineButton[][],
): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token || !isValidMessageText(message.html)) {
    console.error(failure, "invalid_configuration");
    return false;
  }
  const serialized =
    keyboard === undefined ? undefined : serializeReplyMarkup(keyboard);
  if (keyboard !== undefined && serialized === null) {
    console.error(failure, "invalid_configuration");
    return false;
  }
  try {
    await postTelegramMethod(
      token,
      "sendMessage",
      makeMessagePayload(chatId, message.html, serialized ?? undefined),
    );
    return true;
  } catch (error) {
    console.error(
      failure,
      error instanceof TelegramSendError
        ? error.message
        : "telegram_send_failed",
    );
    return false;
  }
}

/**
 * The developer's private chat. TELEGRAM_ADMIN_ID must be a private user id
 * (positive digits), so this can never reach a group.
 */
export async function sendDeveloperMessage(
  env: Pick<Env, "TELEGRAM_ADMIN_ID" | "TELEGRAM_BOT_TOKEN">,
  message: Markup,
  keyboard?: TelegramInlineButton[][],
): Promise<boolean> {
  const failure = "telegram_developer_delivery_failed";
  if (!env.TELEGRAM_ADMIN_ID || !/^\d{1,16}$/.test(env.TELEGRAM_ADMIN_ID)) {
    console.error(failure, "invalid_configuration");
    return false;
  }
  return sendToChat(env, env.TELEGRAM_ADMIN_ID, message, failure, keyboard);
}

/** A configured trusted group is a negative chat id; anything else is none. */
export function telegramGroupId(
  env: Pick<Env, "TELEGRAM_GROUP_ID">,
): string | null {
  const id = env.TELEGRAM_GROUP_ID;
  return id && /^-\d{1,16}$/.test(id) ? id : null;
}

/** The trusted group. No recipient is ever inferred. */
export async function sendGroupMessage(
  env: Pick<Env, "TELEGRAM_GROUP_ID" | "TELEGRAM_BOT_TOKEN">,
  message: Markup,
  keyboard?: TelegramInlineButton[][],
): Promise<boolean> {
  const id = telegramGroupId(env);
  if (!id) return false;
  return sendToChat(
    env,
    id,
    message,
    "telegram_group_delivery_failed",
    keyboard,
  );
}
