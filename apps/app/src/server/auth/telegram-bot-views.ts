/** Read-only screens of the bot. Every change goes through a confirmation. */
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
  ACCESS_LEVEL_LABELS,
  AREA_LEVELS,
  USER_ROLES,
  USER_ROLE_LABELS,
} from "@kataria-syntex/shared/access";
import { users } from "../db/schema";
import { listDiagnostics } from "../lib/diagnostics";
import type { TelegramInlineButton } from "../lib/telegram";
import { listHistory } from "../modules/history";
import { AuthFlowError } from "./errors";
import { listSignInRequests } from "./otp-login";
import {
  BOT_BACK,
  botPerson,
  botReply,
  botTrust,
  type BotContext,
} from "./telegram-bot-common";
import {
  telegramButtonLabel,
  telegramCompactHash,
  telegramCompactId,
} from "./telegram-input";
import {
  accessMessage,
  devicesMessage,
  historyMessage,
  levelMessage,
  logsMessage,
  requestsMessage,
  statusMessage,
  userMessage,
  usersMessage,
} from "./telegram-messages";
import { lastSeenByUser, listUserDevices, listUsers } from "./users";

const USERS_PAGE = 10;
const DEVICES_PAGE = 8;
const HISTORY_PAGE = 8;

export async function botUserList(
  context: BotContext,
  offset = 0,
): Promise<void> {
  const roles =
    botTrust(context) === "developer"
      ? USER_ROLES
      : USER_ROLES.filter((role) => role !== "developer");
  const all = await listUsers(context.db, roles);
  const keyboard: TelegramInlineButton[][] = all
    .slice(offset, offset + USERS_PAGE)
    .map((person) => [
      {
        text: telegramButtonLabel(
          `${person.name} · ${USER_ROLE_LABELS[person.role]}${person.status === "disabled" ? " · Blocked" : ""}`,
        ),
        callback_data: `users:${telegramCompactId(person.id)}`,
      },
    ]);
  if (all.length > offset + USERS_PAGE)
    keyboard.push([
      {
        text: "More users",
        callback_data: `users-page:${offset + USERS_PAGE}`,
      },
    ]);
  keyboard.push(
    [{ text: "Add staff", callback_data: "guide:add_user" }],
    BOT_BACK,
  );
  await botReply(context, usersMessage(all.length), keyboard);
}

export async function botUserDetails(
  context: BotContext,
  reference: string,
): Promise<void> {
  const person = await botPerson(context, reference, "details");
  const lastSeen = await lastSeenByUser(context.db, [person.id]);
  const id = telegramCompactId(person.id);
  const keyboard: TelegramInlineButton[][] = [
    [{ text: "Edit details", callback_data: `edit-user:${id}` }],
  ];
  const reset = { text: "Reset sign-in", callback_data: `reset:${id}` };
  if (person.role === "developer") keyboard.push([reset]);
  else {
    const blocked = person.status === "disabled";
    keyboard.push([
      {
        text: blocked ? "Unblock" : "Block",
        callback_data: `${blocked ? "unblock" : "block"}:${id}`,
      },
      reset,
    ]);
    keyboard.push(
      person.role === "staff"
        ? [
            { text: "Access", callback_data: `access:${id}` },
            { text: "Make admin", callback_data: `admin:${id}` },
          ]
        : [{ text: "Make staff", callback_data: `staff:${id}` }],
    );
  }
  if (person.status === "active")
    keyboard.push([{ text: "Create code", callback_data: `code:${id}` }]);
  keyboard.push(
    [
      { text: "Devices", callback_data: `devices:${id}` },
      { text: "Signing in", callback_data: `codes-for:${id}` },
    ],
    [{ text: "Users", callback_data: "menu:users" }],
  );
  await botReply(
    context,
    userMessage(person, lastSeen.get(person.id)),
    keyboard,
  );
}

/** Only staff have access to set. */
export async function botStaff(context: BotContext, reference: string) {
  const person = await botPerson(context, reference, "authority");
  if (person.role !== "staff") throw new AuthFlowError("invalid_request");
  return person;
}

export async function botAccess(
  context: BotContext,
  reference: string,
): Promise<void> {
  const person = await botStaff(context, reference);
  const id = telegramCompactId(person.id);
  const keyboard: TelegramInlineButton[][] = ACCESS_AREAS.map((area, index) => [
    {
      text: `${ACCESS_AREA_LABELS[area]}: ${ACCESS_LEVEL_LABELS[person.access[area]]}`,
      callback_data: `area:${id}:${index}`,
    },
  ]);
  keyboard.push(
    [
      {
        text: person.access.delete ? "Delete: On" : "Delete: Off",
        callback_data: `del:${id}:${person.access.delete ? 0 : 1}`,
      },
    ],
    [{ text: "Back", callback_data: `users:${id}` }],
  );
  await botReply(context, accessMessage(person), keyboard);
}

export async function botAreaLevels(
  context: BotContext,
  reference: string,
  areaIndex: number,
): Promise<void> {
  const person = await botStaff(context, reference);
  const area = ACCESS_AREAS[areaIndex];
  if (!area) throw new AuthFlowError("invalid_request");
  const id = telegramCompactId(person.id);
  await botReply(context, levelMessage(person, area), [
    AREA_LEVELS[area].map((level, index) => ({
      text: `${person.access[area] === level ? "✓ " : ""}${ACCESS_LEVEL_LABELS[level]}`,
      callback_data: `set:${id}:${areaIndex}:${index}`,
    })),
    [{ text: "Back", callback_data: `access:${id}` }],
  ]);
}

export async function botDeviceList(
  context: BotContext,
  reference: string,
  offset = 0,
): Promise<void> {
  const person = await botPerson(context, reference, "details");
  const all = await listUserDevices(context.db, person.id);
  const shown = all.slice(offset, offset + DEVICES_PAGE);
  const id = telegramCompactId(person.id);
  const keyboard: TelegramInlineButton[][] = shown.map((device) => [
    {
      text: telegramButtonLabel(`Remove ${device.label}`),
      callback_data: `revoke:${id}:${telegramCompactId(device.id)}`,
    },
  ]);
  if (all.length > offset + DEVICES_PAGE)
    keyboard.push([
      {
        text: "More devices",
        callback_data: `devices:${id}:${offset + DEVICES_PAGE}`,
      },
    ]);
  keyboard.push([{ text: "Back", callback_data: `users:${id}` }]);
  await botReply(context, devicesMessage(person, shown), keyboard);
}

export async function botSignInRequests(
  context: BotContext,
  options: { cursor?: string; userId?: string } = {},
): Promise<void> {
  if (options.userId) await botPerson(context, options.userId, "details");
  const page = await listSignInRequests(context.db, {
    ...options,
    includeDeveloper: botTrust(context) === "developer",
  });
  const keyboard: TelegramInlineButton[][] = [];
  if (page.nextCursor && !options.userId)
    keyboard.push([
      {
        text: "More",
        callback_data: `code-page:${telegramCompactId(page.nextCursor)}`,
      },
    ]);
  keyboard.push(
    [
      {
        text: "Refresh",
        callback_data: options.userId
          ? `codes-for:${telegramCompactId(options.userId)}`
          : "menu:codes",
      },
    ],
    BOT_BACK,
  );
  await botReply(context, requestsMessage(page.requests), keyboard);
}

export async function botHistory(
  context: BotContext,
  cursor?: string,
): Promise<void> {
  const page = await listHistory(context.db, { cursor }, HISTORY_PAGE);
  const keyboard: TelegramInlineButton[][] = [];
  if (page.nextCursor)
    keyboard.push([
      { text: "Earlier", callback_data: `history:${page.nextCursor}` },
    ]);
  keyboard.push([{ text: "Refresh", callback_data: "menu:history" }], BOT_BACK);
  await botReply(context, historyMessage(page.items), keyboard);
}

/** Failure logs live in D1, so they still answer while TiDB is down. */
export async function botLogs(
  context: BotContext,
  cursor?: string,
): Promise<void> {
  const page = await listDiagnostics(context.env.DIAGNOSTICS_DB, cursor);
  const keyboard: TelegramInlineButton[][] = [];
  if (page.nextCursor)
    keyboard.push([
      {
        text: "More",
        callback_data: `logs:${telegramCompactHash(page.nextCursor)}`,
      },
    ]);
  keyboard.push([{ text: "Refresh", callback_data: "menu:logs" }], BOT_BACK);
  await botReply(context, logsMessage(page), keyboard);
}

export async function botStatus(context: BotContext): Promise<void> {
  let databaseUp = true;
  try {
    await context.db.select({ id: users.id }).from(users).limit(1);
  } catch {
    databaseUp = false;
  }
  await botReply(context, statusMessage(databaseUp), [BOT_BACK]);
}
