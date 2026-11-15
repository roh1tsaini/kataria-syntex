import { z } from "zod";

const numericId = z.number().int().positive().safe();
const sender = z.object({ id: numericId, is_bot: z.boolean().optional() });
const chat = z.object({
  id: z.number().int().safe(),
  type: z.string().max(32),
});
const messageReference = z.object({
  message_id: numericId,
  date: z.number().int().nonnegative().safe(),
  chat,
});
const message = messageReference.extend({
  from: sender.optional(),
  sender_chat: z.unknown().optional(),
  text: z.string().max(4096).optional(),
  reply_to_message: z.object({ from: sender.optional() }).optional(),
});

/** Only the message and callback fields the app uses survive parsing. */
export const telegramUpdateSchema = z
  .object({
    update_id: z.number().int().nonnegative().safe(),
    message: message.optional(),
    callback_query: z
      .object({
        id: z.string().min(1).max(256),
        from: sender,
        data: z
          .string()
          .min(1)
          .max(64)
          .refine((value) => new TextEncoder().encode(value).byteLength <= 64)
          .optional(),
        message: messageReference.optional(),
      })
      .optional(),
  })
  .refine((value) => !(value.message && value.callback_query));
export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;

const commandNames = [
  "start",
  "help",
  "status",
  "whoami",
  "staff",
  "add_staff",
  "edit_staff",
  "disable_staff",
  "enable_staff",
  "reset_staff",
  "devices",
  "revoke_device",
  "assign_role",
  "roles",
  "add_role",
  "edit_role",
  "codes",
  "code",
  "logs",
  "events",
  "admins",
  "allow",
  "remove_admin",
  "setup",
  "recover",
] as const;
export type TelegramCommandName = (typeof commandNames)[number];
export function parseTelegramCommand(
  text: string,
): { name: TelegramCommandName; argument: string } | null {
  const match =
    /^\/([a-z_]{1,32})(?:@[a-z0-9_]{1,64})?(?:\s+([\s\S]*))?$/i.exec(
      text.trim(),
    );
  const name = match?.[1]?.toLowerCase();
  if (!name || !(commandNames as readonly string[]).includes(name)) return null;
  return {
    name: name as TelegramCommandName,
    argument: match?.[2]?.trim() ?? "",
  };
}

/** A backslash escapes a pipe or another backslash; other characters remain literal. */
export function telegramFields(argument: string): string[] {
  if (argument.length > 4096) throw new Error("invalid_command_fields");
  const fields: string[] = [];
  let field = "";
  for (let index = 0; index < argument.length; index++) {
    const char = argument[index];
    const next = argument[index + 1];
    if (char === "\\" && (next === "|" || next === "\\")) {
      field += next;
      index++;
    } else if (char === "|") {
      fields.push(field.trim());
      field = "";
    } else field += char;
  }
  fields.push(field.trim());
  if (fields.length > 12) throw new Error("invalid_command_fields");
  return fields;
}

/** Two UUIDs fit inside a Telegram button's 64-byte callback limit. */
export function telegramCompactId(id: string): string {
  if (!z.string().uuid().safeParse(id).success)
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
    return z.string().uuid().safeParse(id).success &&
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
