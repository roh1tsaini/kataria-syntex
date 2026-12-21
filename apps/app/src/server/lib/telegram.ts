import type { Env } from "../env";
import { readBoundedJson } from "./http-json";
import { isRecord } from "./validate";

const API = "https://api.telegram.org";
const REQUEST_TIMEOUT_MS = 5_000;
const MAX_MESSAGE_LENGTH = 4096;
const MAX_CALLBACK_TEXT_LENGTH = 200;
const MAX_CALLBACK_QUERY_ID_BYTES = 256;
const MAX_BUTTON_TEXT_BYTES = 128;
const MAX_MESSAGE_ID = 2_147_483_647;

type TelegramMethod = "sendMessage" | "editMessageText" | "answerCallbackQuery";

export type TelegramInlineButton = {
  text: string;
  callback_data: string;
};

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

function makeMessagePayload(
  chatId: number | string,
  text: string,
  keyboard?: TelegramInlineButton[][],
): Record<string, unknown> {
  return {
    chat_id: chatId,
    text,
    link_preview_options: { is_disabled: true },
    ...(keyboard === undefined
      ? {}
      : {
          reply_markup: {
            inline_keyboard: keyboard.map((row) =>
              row.map(({ text: label, callback_data }) => ({
                text: label,
                callback_data,
              })),
            ),
          },
        }),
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
      redirect: "error",
    });
  } catch {
    throw new TelegramSendError("telegram_network_error");
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new TelegramSendError(`telegram_http_${response.status}`);
  }
  let result: unknown;
  try {
    result = await readBoundedJson(response);
  } catch {
    throw new TelegramSendError("telegram_response_invalid");
  }
  if (!isRecord(result) || result.ok !== true) {
    throw new TelegramSendError(telegramErrorCode(result));
  }
  return result.result;
}

async function postMessage(
  token: string,
  chatId: number | string,
  text: string,
): Promise<void> {
  if (!isValidChatId(chatId) || !isValidMessageText(text)) {
    throw new TelegramSendError("telegram_invalid_request");
  }
  await postTelegramMethod(
    token,
    "sendMessage",
    makeMessagePayload(chatId, text),
  );
}

/** Sends plain text and returns the provider-assigned message identifier. */
export async function sendTelegramMessage(
  env: { TELEGRAM_BOT_TOKEN?: string },
  chatId: number | string,
  text: string,
  keyboard?: TelegramInlineButton[][],
): Promise<{ messageId: number } | null> {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (
    !isValidBotToken(token) ||
    !isValidChatId(chatId) ||
    !isValidMessageText(text) ||
    (keyboard !== undefined && !isValidKeyboard(keyboard))
  ) {
    return null;
  }
  try {
    const result = await postTelegramMethod(
      token,
      "sendMessage",
      makeMessagePayload(chatId, text, keyboard),
    );
    if (!isRecord(result) || !isValidMessageId(result.message_id)) return null;
    return { messageId: result.message_id };
  } catch {
    return null;
  }
}

/** Edits plain text and an optional inline keyboard on an existing message. */
export async function editTelegramMessage(
  env: { TELEGRAM_BOT_TOKEN?: string },
  chatId: number | string,
  messageId: number,
  text: string,
  keyboard?: TelegramInlineButton[][],
): Promise<boolean> {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (
    !isValidBotToken(token) ||
    !isValidChatId(chatId) ||
    !isValidMessageId(messageId) ||
    !isValidMessageText(text) ||
    (keyboard !== undefined && !isValidKeyboard(keyboard))
  ) {
    return false;
  }
  try {
    const result = await postTelegramMethod(token, "editMessageText", {
      ...makeMessagePayload(chatId, text, keyboard),
      message_id: messageId,
    });
    return (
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
    });
    return result === true;
  } catch {
    return false;
  }
}

/**
 * Owner sign-in codes and owner setup codes go ONLY to the owner's personal
 * chat: TELEGRAM_ADMIN_ID must be a private user id (positive digits), so this
 * function can never target a group. There is no other recipient. Returns a
 * real delivery result; never logs the bot URL, message text, codes or
 * credentials.
 */
export async function sendOwnerPrivateMessage(
  env: Pick<Env, "TELEGRAM_ADMIN_ID" | "TELEGRAM_BOT_TOKEN">,
  text: string,
): Promise<boolean> {
  if (
    !env.TELEGRAM_ADMIN_ID ||
    !/^\d{1,16}$/.test(env.TELEGRAM_ADMIN_ID) ||
    !env.TELEGRAM_BOT_TOKEN ||
    text.length === 0 ||
    text.length > MAX_MESSAGE_LENGTH
  ) {
    console.error("telegram_owner_delivery_failed", "invalid_configuration");
    return false;
  }
  try {
    await postMessage(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_ADMIN_ID, text);
    return true;
  } catch (error) {
    console.error(
      "telegram_owner_delivery_failed",
      error instanceof TelegramSendError
        ? error.message
        : "telegram_send_failed",
    );
    return false;
  }
}

/**
 * Non-owner sign-in codes and operational notices go only to the explicitly
 * configured private group (TELEGRAM_GROUP_ID must be a negative group id),
 * never to an inferred recipient. Owner sign-in codes must never be delivered
 * here; they go only through sendOwnerPrivateMessage. A delivery failure must
 * neither expose the code nor invalidate the central copy.
 */
export async function sendPrivateGroupMessage(
  env: Pick<Env, "TELEGRAM_GROUP_ID" | "TELEGRAM_BOT_TOKEN">,
  text: string,
): Promise<boolean> {
  if (
    !env.TELEGRAM_GROUP_ID ||
    !/^-\d{1,16}$/.test(env.TELEGRAM_GROUP_ID) ||
    !env.TELEGRAM_BOT_TOKEN ||
    !text ||
    text.length > MAX_MESSAGE_LENGTH
  )
    return false;
  try {
    await postMessage(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_GROUP_ID, text);
    return true;
  } catch {
    // A delivery failure must neither expose the code nor invalidate the central copy.
    console.error("telegram_staff_delivery_failed");
    return false;
  }
}

export type LoginCodeAudience = "owner" | "user";

/**
 * The one delivery router for sign-in codes. The configured owner's code goes
 * only to TELEGRAM_ADMIN_ID's private chat. Every other user's code goes to
 * the configured private group when one is set, and otherwise to
 * TELEGRAM_ADMIN_ID's private chat. No other recipient is ever tried.
 */
export async function sendLoginCodeMessage(
  env: Pick<
    Env,
    "TELEGRAM_ADMIN_ID" | "TELEGRAM_GROUP_ID" | "TELEGRAM_BOT_TOKEN"
  >,
  audience: LoginCodeAudience,
  text: string,
): Promise<boolean> {
  if (
    audience === "user" &&
    env.TELEGRAM_GROUP_ID &&
    /^-\d{1,16}$/.test(env.TELEGRAM_GROUP_ID)
  ) {
    return sendPrivateGroupMessage(env, text);
  }
  return sendOwnerPrivateMessage(env, text);
}
