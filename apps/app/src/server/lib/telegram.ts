import type { Env } from "../env";
import { readBoundedJson } from "./http-json";

const API = "https://api.telegram.org";
const REQUEST_TIMEOUT_MS = 5_000;

class TelegramSendError extends Error {}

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

async function postMessage(
  token: string,
  chatId: number | string,
  text: string,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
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
  if (
    typeof result !== "object" ||
    result === null ||
    !("ok" in result) ||
    result.ok !== true
  ) {
    throw new TelegramSendError(telegramErrorCode(result));
  }
}

/** Returns a real delivery result; never logs the bot URL, message or credential. */
export async function sendOwnerMessage(
  env: Pick<Env, "TELEGRAM_ADMIN_ID" | "TELEGRAM_BOT_TOKEN">,
  text: string,
): Promise<boolean> {
  if (
    !env.TELEGRAM_ADMIN_ID ||
    !/^\d{1,16}$/.test(env.TELEGRAM_ADMIN_ID) ||
    !env.TELEGRAM_BOT_TOKEN ||
    text.length === 0 ||
    text.length > 4096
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

export async function answerTelegram(
  token: string,
  chatId: number,
  text: string,
): Promise<void> {
  await postMessage(token, chatId, text);
}
