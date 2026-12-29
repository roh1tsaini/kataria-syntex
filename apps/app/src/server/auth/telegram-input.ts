import { boolean, number, object, string, unknown } from "zod";
import type { z } from "zod";

const numericId = number().int().positive().safe();
const sender = object({
  id: numericId,
  is_bot: boolean().optional(),
  first_name: string().max(256).optional(),
});
const chat = object({
  id: number().int().safe(),
  type: string().max(32),
});
const messageReference = object({
  message_id: numericId,
  date: number().int().nonnegative().safe(),
  chat,
});
const contact = object({
  phone_number: string().min(1).max(32),
  user_id: numericId.optional(),
});
const message = messageReference.extend({
  from: sender.optional(),
  sender_chat: unknown().optional(),
  text: string().max(4096).optional(),
  contact: contact.optional(),
  reply_to_message: object({
    message_id: numericId.optional(),
    from: sender.optional(),
  }).optional(),
});

/** Only the message and callback fields the app uses survive parsing. */
export const telegramUpdateSchema = object({
  update_id: number().int().nonnegative().safe(),
  message: message.optional(),
  callback_query: object({
    id: string().min(1).max(256),
    from: sender,
    data: string()
      .min(1)
      .max(64)
      .refine((value) => new TextEncoder().encode(value).byteLength <= 64)
      .optional(),
    message: messageReference.optional(),
  }).optional(),
}).refine((value) => !(value.message && value.callback_query));
export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;

const commandNames = ["start", "menu", "setup", "cancel"] as const;
export type TelegramCommandName = (typeof commandNames)[number];

export function parseTelegramCommand(
  text: string,
): { name: TelegramCommandName } | null {
  const match = /^\/([a-z_]{1,32})(?:@[a-z0-9_]{1,64})?(?:\s+[\s\S]*)?$/i.exec(
    text.trim(),
  );
  const name = match?.[1]?.toLowerCase();
  if (!name || !(commandNames as readonly string[]).includes(name)) return null;
  return { name: name as TelegramCommandName };
}

/** Compact positive Telegram user ID for group button ownership checks. */
export function telegramCompactActorId(actorId: string): string {
  if (!/^[1-9]\d{0,15}$/.test(actorId)) throw new Error("invalid_actor_id");
  const numeric = Number(actorId);
  if (!Number.isSafeInteger(numeric) || numeric <= 0)
    throw new Error("invalid_actor_id");
  return numeric.toString(36);
}

export function telegramExpandActorId(value: string): string | null {
  if (!/^[0-9a-z]{1,12}$/.test(value)) return null;
  const numeric = Number.parseInt(value, 36);
  if (!Number.isSafeInteger(numeric) || numeric <= 0) return null;
  const roundTrip = numeric.toString(36);
  return roundTrip === value ? String(numeric) : null;
}

/** Two UUIDs fit inside a Telegram button's 64-byte callback limit. */
export function telegramCompactId(id: string): string {
  if (!string().uuid().safeParse(id).success)
    throw new Error("invalid_callback_id");
  const bytes = id
    .replaceAll("-", "")
    .match(/.{2}/g)
    ?.map((value) => Number.parseInt(value, 16));
  if (!bytes || bytes.length !== 16) throw new Error("invalid_callback_id");
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
export function telegramExpandId(value: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$/.test(value)) return null;
  try {
    const decoded = atob(
      value.replaceAll("-", "+").replaceAll("_", "/") + "==",
    );
    if (decoded.length !== 16) return null;
    const hex = [...decoded]
      .map((char) => char.charCodeAt(0).toString(16).padStart(2, "0"))
      .join("");
    const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    return string().uuid().safeParse(id).success &&
      telegramCompactId(id) === value
      ? id
      : null;
  } catch {
    return null;
  }
}

export function telegramCompactHash(value: string): string {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error("invalid_callback_id");
  const bytes = value.match(/.{2}/g)?.map((pair) => Number.parseInt(pair, 16));
  if (!bytes) throw new Error("invalid_callback_id");
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
export function telegramExpandHash(value: string): string | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null;
  try {
    const decoded = atob(value.replaceAll("-", "+").replaceAll("_", "/") + "=");
    const hex = [...decoded]
      .map((char) => char.charCodeAt(0).toString(16).padStart(2, "0"))
      .join("");
    return hex.length === 64 && telegramCompactHash(hex) === value ? hex : null;
  } catch {
    return null;
  }
}

export function telegramButtonLabel(value: string): string {
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (new TextEncoder().encode(clean).byteLength <= 100)
    return clean || "Details";
  let result = "";
  let bytes = 0;
  for (const char of clean) {
    const size = new TextEncoder().encode(char).byteLength;
    if (bytes + size > 97) break;
    bytes += size;
    result += char;
  }
  return `${result}…`;
}
