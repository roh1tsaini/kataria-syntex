import type { TelegramInlineButton } from "../lib/telegram";
import { listDiagnostics } from "../lib/diagnostics";
import { managementRead } from "./management";
import { listDevices, listUsers } from "./staff";
import { listLoginCodes } from "./otp-login";
import { listManagementEvents } from "./management-events";
import {
  botManagementActor,
  botReply,
  botUser,
  type BotContext,
} from "./telegram-bot-common";
import {
  telegramButtonLabel,
  telegramCompactId,
  telegramCompactHash,
} from "./telegram-input";
import { AuthFlowError, AuthorizationError } from "./errors";
import { isTelegramPrimaryOwner } from "./telegram-authority";
import type { TelegramActionKind } from "../db/telegram-admin";

const back: TelegramInlineButton[] = [
  { text: "Main menu", callback_data: "menu:help" },
];
const expiryTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const istDateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
function formatIstDateTime(value: string | number | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime()))
    return typeof value === "string" ? value : "";
  return istDateTime.format(date).replace(/\s+/g, " ").trim().toLowerCase();
}

export const TELEGRAM_ACTION_LABELS: Readonly<
  Record<TelegramActionKind, string>
> = {
  "user.create": "User created",
  "user.update": "User updated",
  "user.reset": "User access reset",
  "owner.otp.issue": "Owner OTP issued",
  "device.revoke": "Device revoked",
};

export async function botUserList(
  context: BotContext,
  cursor?: string,
): Promise<void> {
  const page = await listUsers(context.db, cursor, 10);
  const keyboard: TelegramInlineButton[][] = page.users.map((person) => [
    {
      text: telegramButtonLabel(`${person.name} · ${person.status}`),
      callback_data: `users:${telegramCompactId(person.id)}`,
    },
  ]);
  if (page.nextCursor)
    keyboard.push([
      {
        text: "More users",
        callback_data: `users-page:${telegramCompactId(page.nextCursor)}`,
      },
    ]);
  keyboard.push([{ text: "Add user", callback_data: "guide:add_user" }], back);
  await botReply(
    context,
    page.users.length
      ? "Users\nSelect a person, or send /users USER using their mobile, email or user ID."
      : "No users yet. Run /setup MOBILE on an empty database, or add a user below.",
    keyboard,
  );
}

export async function botUserDetails(
  context: BotContext,
  reference: string,
): Promise<void> {
  const person = await botUser(context, reference);
  const id = telegramCompactId(person.id);
  await botReply(
    context,
    [
      `${person.name}`,
      `Mobile: ${person.phone}`,
      `Email: ${person.email ?? "Not added"}`,
      `Account: ${person.status}`,
      `User ID: ${person.id}`,
    ].join("\n"),
    [
      [{ text: "Edit details", callback_data: `edit-user:${id}` }],
      [
        {
          text:
            person.status === "active" ? "Disable account" : "Activate account",
          callback_data: `${person.status === "active" ? "disable" : "enable"}:${id}`,
        },
        { text: "Reset access", callback_data: `reset:${id}` },
      ],
      [
        { text: "Devices", callback_data: `devices:${id}` },
        { text: "Pending sign-in codes", callback_data: `codes-for:${id}` },
      ],
      back,
    ],
  );
}

export async function botCodeList(
  context: BotContext,
  cursor?: string,
  userId?: string,
): Promise<void> {
  const page = await listLoginCodes(
    context.db,
    botManagementActor(context),
    cursor,
    { limit: 10, ...(userId ? { userId } : {}) },
  );
  const keyboard: TelegramInlineButton[][] = [];
  if (page.nextCursor && !userId)
    keyboard.push([
      {
        text: "More codes",
        callback_data: `code-page:${telegramCompactId(page.nextCursor)}`,
      },
    ]);
  keyboard.push(
    [
      {
        text: "Refresh codes",
        callback_data: userId
          ? `codes-for:${telegramCompactId(userId)}`
          : "menu:codes",
      },
    ],
    back,
  );
  await botReply(
    context,
    page.codes.length
      ? page.codes
          .map((row) => {
            const remainingMinutes = Math.max(
              0,
              Math.ceil((Date.parse(row.expiresAt) - Date.now()) / 60_000),
            );
            return `${row.name} · ${row.phone}\nDevice: ${row.deviceLabel}\nRequest: ${row.requestId.slice(0, 8)}\nCreated ${expiryTime.format(new Date(row.createdAt))} IST\nExpires in ${remainingMinutes} min (${expiryTime.format(new Date(row.expiresAt))} IST)`;
          })
          .join("\n\n")
      : "No pending sign-in codes.",
    keyboard,
  );
}

export async function botDeviceList(
  context: BotContext,
  userId: string,
  cursor?: string,
): Promise<void> {
  const person = await botUser(context, userId);
  const page = await listDevices(context.db, person.id, cursor, 10);
  const id = telegramCompactId(person.id);
  const keyboard: TelegramInlineButton[][] = page.devices
    .filter((device) => !device.revokedAt)
    .map((device) => [
      {
        text: telegramButtonLabel(`Revoke ${device.label}`),
        callback_data: `revoke:${id}:${telegramCompactId(device.id)}`,
      },
    ]);
  if (page.nextCursor)
    keyboard.push([
      {
        text: "More devices",
        callback_data: `devices:${id}:${telegramCompactId(page.nextCursor)}`,
      },
    ]);
  keyboard.push([{ text: "Back to user", callback_data: `users:${id}` }]);
  await botReply(
    context,
    `${person.name}'s devices\n\n${page.devices.length ? page.devices.map((device) => `${device.label} · ${device.platform}${device.revokedAt ? " · Revoked" : ""}\nID: ${device.id}\nLast active: ${formatIstDateTime(device.lastSeenAt)}`).join("\n\n") : "No devices found."}`,
    keyboard,
  );
}

export async function botEventList(
  context: BotContext,
  cursor?: string,
): Promise<void> {
  const page = await listManagementEvents(
    context.db,
    botManagementActor(context),
    cursor,
    10,
  );
  const keyboard: TelegramInlineButton[][] = [];
  if (page.nextCursor)
    keyboard.push([
      {
        text: "Earlier management changes",
        callback_data: `events:${page.nextCursor}`,
      },
    ]);
  keyboard.push([{ text: "Refresh", callback_data: "menu:events" }], back);
  await botReply(
    context,
    page.items.length
      ? page.items
          .map((event) => {
            const actor = /^\d{1,16}$/.test(event.actorId)
              ? `By Telegram ${event.actorId}`
              : `Actor: ${event.actorId}`;
            return `${TELEGRAM_ACTION_LABELS[event.action]}\nTarget: ${event.subjectId}\n${actor}\n${formatIstDateTime(event.at)}`;
          })
          .join("\n\n")
      : "No management changes recorded yet.",
    keyboard,
  );
}

/** Shown only when the owner authority recheck cannot reach TiDB. */
const DIAGNOSTIC_AUTHORITY_WARNING =
  "Database unreachable; owner authority could not be re-verified.";

/**
 * The primary owner goes through the same database recheck as any management
 * read: the account/database must answer. A rejected authority always fails
 * closed. Only a TiDB read that cannot answer at all falls back to the D1
 * diagnostics store, and only for the primary Telegram owner, so /logs still
 * works in an outage.
 */
async function recheckDiagnosticAuthority(
  context: BotContext,
): Promise<string | null> {
  try {
    await managementRead(
      context.db,
      botManagementActor(context),
      async () => undefined,
    );
    return null;
  } catch (error) {
    if (error instanceof AuthorizationError || error instanceof AuthFlowError)
      throw error;
    if (!isTelegramPrimaryOwner(context.env, context.actor)) throw error;
    return DIAGNOSTIC_AUTHORITY_WARNING;
  }
}

export async function botDiagnosticList(
  context: BotContext,
  cursor?: string,
): Promise<void> {
  const warning = await recheckDiagnosticAuthority(context);
  const page = await listDiagnostics(context.env.DIAGNOSTICS_DB, cursor);
  const keyboard: TelegramInlineButton[][] = [];
  if (page.nextCursor)
    keyboard.push([
      {
        text: "More failure logs",
        callback_data: `logs:${telegramCompactHash(page.nextCursor)}`,
      },
    ]);
  keyboard.push([{ text: "Refresh logs", callback_data: "menu:logs" }], back);
  const text = !page.available
    ? "Failure logs are currently unavailable. Management history is separate and remains available through /events."
    : page.items.length
      ? page.items
          .map(
            (item) =>
              `${item.code} · ${item.platform}\n${item.route} · ${item.occurrences} occurrence(s)\nLast seen: ${formatIstDateTime(item.lastSeen)}\nReference: ${item.correlationId}`,
          )
          .join("\n\n")
      : "No recent failure logs.";
  await botReply(context, warning ? `${warning}\n\n${text}` : text, keyboard);
}
