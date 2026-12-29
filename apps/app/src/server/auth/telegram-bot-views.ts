/** Read-only screens of the bot. Every change goes through a confirmation. */
import { eq } from "drizzle-orm";
import { USER_ROLES, USER_ROLE_LABELS } from "@kataria-syntex/shared/access";
import { users } from "../db/schema";
import { listDiagnostics } from "../lib/diagnostics";
import type { TelegramInlineButton } from "../lib/telegram";
import { listHistory } from "../modules/history";
import { AuthFlowError } from "./errors";
import { listSignInRequests } from "./otp-login";
import {
  BOT_HOME_ROW,
  BOT_MAIN_KEYBOARD,
  botPerson,
  botShow,
  botTrust,
  type BotContext,
} from "./telegram-bot-common";
import {
  telegramButtonLabel,
  telegramCompactHash,
  telegramCompactId,
} from "./telegram-input";
import {
  databaseDownStartMessage,
  devicesMessage,
  editMenuMessage,
  healthMessage,
  historyMessage,
  mainMenuMessage,
  requestsMessage,
  userMessage,
  usersMessage,
  welcomeSetupMessage,
} from "./telegram-messages";
import { lastSeenByUser, listUserDevices, listUsers } from "./users";

const USERS_PAGE = 10;
const DEVICES_PAGE = 8;
const HISTORY_PAGE = 8;

/** Main menu answers immediately without touching TiDB so it works during outages. */
export async function botMainMenu(context: BotContext): Promise<void> {
  botTrust(context);
  await botShow(context, mainMenuMessage(false), BOT_MAIN_KEYBOARD);
}

/**
 * `/start`: in the developer's private chat, checks whether an owner account
 * exists. Shows welcome + Setup when empty, an outage notice if TiDB is down,
 * or the main menu otherwise.
 */
export async function botStart(context: BotContext): Promise<void> {
  const trust = botTrust(context);
  if (trust !== "developer") {
    await botShow(context, mainMenuMessage(false), BOT_MAIN_KEYBOARD);
    return;
  }
  let existing: { id: string; status: string } | undefined;
  try {
    existing = (
      await context.db
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.role, "developer"))
        .limit(1)
    )[0];
  } catch {
    await botShow(context, databaseDownStartMessage(), [
      [{ text: "💚 App health", callback_data: "menu:health" }],
      BOT_HOME_ROW,
    ]);
    return;
  }
  if (!existing) {
    await botShow(context, welcomeSetupMessage(), [
      [{ text: "Set up my account", callback_data: "flow:setup" }],
    ]);
    return;
  }
  if (existing.status === "pending") {
    await botShow(context, mainMenuMessage(true), [
      [{ text: "Set up my account", callback_data: "flow:setup" }],
      ...BOT_MAIN_KEYBOARD,
    ]);
    return;
  }
  await botShow(context, mainMenuMessage(false), BOT_MAIN_KEYBOARD);
}

export async function botUserList(
  context: BotContext,
  offset = 0,
): Promise<void> {
  const roles =
    botTrust(context) === "developer"
      ? USER_ROLES
      : USER_ROLES.filter((role) => role !== "developer");
  const all = await listUsers(context.db, roles);
  const safeOffset = Math.max(0, Math.min(offset, Math.max(0, all.length - 1)));
  const pageStart = Math.floor(safeOffset / USERS_PAGE) * USERS_PAGE;
  const pages = Math.max(1, Math.ceil(all.length / USERS_PAGE));
  const currentPage = Math.floor(pageStart / USERS_PAGE) + 1;
  const keyboard: TelegramInlineButton[][] = all
    .slice(pageStart, pageStart + USERS_PAGE)
    .map((person) => [
      {
        text: telegramButtonLabel(
          `${person.name} · ${USER_ROLE_LABELS[person.role]}${person.status === "disabled" ? " · Blocked" : ""}`,
        ),
        callback_data: `users:${telegramCompactId(person.id)}`,
      },
    ]);
  const pager: TelegramInlineButton[] = [];
  if (pageStart > 0) {
    pager.push({
      text: "⬅️ Previous",
      callback_data: `users-page:${pageStart - USERS_PAGE}`,
    });
  }
  if (all.length > pageStart + USERS_PAGE) {
    pager.push({
      text: "Next ➡️",
      callback_data: `users-page:${pageStart + USERS_PAGE}`,
    });
  }
  if (pager.length) keyboard.push(pager);
  keyboard.push(
    [
      { text: "🔍 Find a person", callback_data: "flow:find" },
      { text: "➕ Add staff", callback_data: "flow:add" },
    ],
    BOT_HOME_ROW,
  );
  await botShow(
    context,
    usersMessage(all.length, currentPage, pages),
    keyboard,
  );
}

export async function botUserDetails(
  context: BotContext,
  reference: string,
): Promise<void> {
  const person = await botPerson(context, reference, "details");
  const lastSeen = await lastSeenByUser(context.db, [person.id]);
  const id = telegramCompactId(person.id);
  const keyboard: TelegramInlineButton[][] = [];
  if (person.status === "active") {
    keyboard.push([
      { text: "🔑 Give sign-in code", callback_data: `code:${id}` },
    ]);
  }
  if (person.role === "staff") {
    keyboard.push([
      { text: "🔐 What they can open", callback_data: `access:${id}` },
    ]);
  }
  keyboard.push([
    { text: "✏️ Edit details", callback_data: `edit:${id}` },
    { text: "📱 Devices", callback_data: `devices:${id}` },
  ]);
  if (person.role === "developer") {
    keyboard.push([
      { text: "🚪 Sign out everywhere", callback_data: `reset:${id}` },
    ]);
  } else {
    const blocked = person.status === "disabled";
    keyboard.push([
      { text: "🚪 Sign out everywhere", callback_data: `reset:${id}` },
      {
        text: blocked ? "✅ Unblock" : "⛔ Block",
        callback_data: `${blocked ? "unblock" : "block"}:${id}`,
      },
    ]);
    keyboard.push([
      person.role === "staff"
        ? { text: "⬆️ Make admin", callback_data: `admin:${id}` }
        : { text: "⬇️ Make staff", callback_data: `staff:${id}` },
    ]);
  }
  keyboard.push([{ text: "⬅️ Back", callback_data: "menu:users" }]);
  await botShow(
    context,
    userMessage(person, lastSeen.get(person.id)),
    keyboard,
  );
}

/** Opens the Edit details chooser (Name, Phone or Email) without starting a draft yet. */
export async function botEditMenu(
  context: BotContext,
  reference: string,
): Promise<void> {
  const person = await botPerson(context, reference, "details");
  const id = telegramCompactId(person.id);
  await botShow(context, editMenuMessage(person), [
    [
      { text: "Name", callback_data: `ef:${id}:name` },
      { text: "Phone", callback_data: `ef:${id}:phone` },
      { text: "Email", callback_data: `ef:${id}:email` },
    ],
    [{ text: "⬅️ Back", callback_data: `users:${id}` }],
  ]);
}

/** Only staff have per-area access to set. */
export async function botStaff(context: BotContext, reference: string) {
  const person = await botPerson(context, reference, "authority");
  if (person.role !== "staff") throw new AuthFlowError("invalid_request");
  return person;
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
  keyboard.push([{ text: "⬅️ Back", callback_data: `users:${id}` }]);
  await botShow(context, devicesMessage(person, shown), keyboard);
}

export async function botSignInRequests(
  context: BotContext,
  options: { cursor?: string } = {},
): Promise<void> {
  const page = await listSignInRequests(context.db, {
    ...options,
    includeDeveloper: botTrust(context) === "developer",
  });
  const keyboard: TelegramInlineButton[][] = [];
  if (page.nextCursor)
    keyboard.push([
      {
        text: "More",
        callback_data: `code-page:${telegramCompactId(page.nextCursor)}`,
      },
    ]);
  keyboard.push(
    [{ text: "🔄 Refresh", callback_data: "menu:codes" }],
    BOT_HOME_ROW,
  );
  await botShow(context, requestsMessage(page.requests), keyboard);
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
  keyboard.push(
    [{ text: "🔄 Refresh", callback_data: "menu:history" }],
    BOT_HOME_ROW,
  );
  await botShow(context, historyMessage(page.items), keyboard);
}

/**
 * App health combines database reachability with recent problem reports from
 * D1, so it still answers cleanly when TiDB is down.
 */
export async function botHealth(
  context: BotContext,
  cursor?: string,
): Promise<void> {
  let databaseUp = true;
  try {
    await context.db.select({ id: users.id }).from(users).limit(1);
  } catch {
    databaseUp = false;
  }
  const page = await listDiagnostics(context.env.DIAGNOSTICS_DB, cursor);
  const keyboard: TelegramInlineButton[][] = [];
  if (page.nextCursor)
    keyboard.push([
      {
        text: "More",
        callback_data: `logs:${telegramCompactHash(page.nextCursor)}`,
      },
    ]);
  keyboard.push(
    [{ text: "🔄 Refresh", callback_data: "menu:health" }],
    BOT_HOME_ROW,
  );
  await botShow(context, healthMessage(databaseUp, page), keyboard);
}
