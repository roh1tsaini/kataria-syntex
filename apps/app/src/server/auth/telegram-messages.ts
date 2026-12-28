/**
 * Every message text sent to Telegram, as HTML built by `tg`, which escapes
 * each inserted value. Short button labels stay beside their keyboards.
 */
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
  ACCESS_LEVEL_LABELS,
  USER_ROLE_LABELS,
  type AccessArea,
  type AccessLevel,
} from "@kataria-syntex/shared/access";
import {
  formatLoginCode,
  type AuthUser,
  type UserStatus,
} from "@kataria-syntex/shared/auth-core";
import type { ApiCode } from "@kataria-syntex/shared/errors";
import type { HistoryEntry } from "@kataria-syntex/shared/history";
import type { ManagedDevice } from "@kataria-syntex/shared/users";
import type { Notice, NoticePerson } from "../lib/delivery/index";
import { tg, tgJoin, type Markup } from "../lib/telegram-html";
import type { TelegramTrust } from "./telegram-authority";
import type { TelegramCommandName } from "./telegram-input";

const IST = "Asia/Kolkata";
const istDateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST,
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const istTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function formatted(format: Intl.DateTimeFormat, value: string | number) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${format.format(date).replace(/\s+/g, " ")} IST`;
}
const dateTime = (value: string | number) => formatted(istDateTime, value);
const clock = (value: string | number) => formatted(istTime, value);

const STATUS_LABELS: Readonly<Record<UserStatus, string>> = {
  active: "Active",
  disabled: "Blocked",
  pending: "Waiting for first sign-in",
};

const bullet = (field: string, value: string) => tg`• ${field}: ${value}`;

// ── Sign-in notices ─────────────────────────────────────────────────────────

const codeLine = (code: string) =>
  tg`Code: <code>${formatLoginCode(code)}</code>`;

const personLines = (person: NoticePerson) =>
  tg`Person: ${person.name}\nRole: ${USER_ROLE_LABELS[person.role]}`;

const deviceLine = (label: string) => tg`Device: <code>${label}</code>`;

function expiryLine(expiresAt: string) {
  const minutes = Math.max(
    1,
    Math.round((Date.parse(expiresAt) - Date.now()) / 60_000),
  );
  return tg`Expires: ${clock(expiresAt)}, in ${minutes} minutes`;
}

function passOnLine(person: NoticePerson): Markup {
  if (person.role === "developer") return tg`<i>Never share this code.</i>`;
  return person.phone
    ? tg`<i>Pass it on only after calling them on their saved number:</i> ${person.phone}`
    : tg`<i>No phone number is saved for them. Make sure who is asking before passing it on.</i>`;
}

export function noticeMessage(notice: Notice): Markup {
  const { person } = notice;
  const now = tg`Time: ${dateTime(Date.now())}`;
  switch (notice.kind) {
    case "sign-in-code":
      return tgJoin([
        tg`<b>Sign-in code</b>`,
        codeLine(notice.code),
        personLines(person),
        deviceLine(notice.deviceLabel),
        now,
        expiryLine(notice.expiresAt),
        passOnLine(person),
      ]);
    case "created-code":
      return tgJoin([
        tg`<b>Created sign-in code</b>`,
        codeLine(notice.code),
        personLines(person),
        tg`Created by: ${notice.createdBy}`,
        now,
        expiryLine(notice.expiresAt),
        tg`Works once. They enter their phone or email as usual, then this code.`,
        passOnLine(person),
      ]);
    case "setup-code":
      return tgJoin([
        tg`<b>Developer setup code</b>`,
        codeLine(notice.code),
        expiryLine(notice.expiresAt),
        tg`Open the app, enter your mobile number, then this code.`,
        passOnLine(person),
      ]);
    case "new-device":
      return tgJoin([
        tg`<b>New device signed in</b>`,
        personLines(person),
        deviceLine(notice.deviceLabel),
        tg`Method: ${notice.method === "QR" ? "QR code" : "Sign-in code"}`,
        now,
        person.role === "developer"
          ? tg`Not you? Remove the device in /devices.`
          : tg`Not expected? Block or reset them in /users.`,
      ]);
    case "code-limit":
      return tgJoin([
        tg`<b>Too many sign-in code requests</b>`,
        personLines(person),
        now,
        tg`No more code messages for them for up to 15 minutes. If they must get in now, create a code with /code.`,
      ]);
  }
}

// ── Operations alerts ───────────────────────────────────────────────────────

export function burstAlertMessage(
  reference: string,
  limit: number,
  groupMinutes: number,
): Markup {
  return tgJoin([
    tg`<b>Traffic shield</b>`,
    tg`Device: ${reference}`,
    tg`Limit: ${limit} signed-in requests per minute`,
    tg`Alert grouping: one per device per ${groupMinutes} minutes`,
    tg`This device is temporarily throttled. No session or account was changed.`,
  ]);
}

export function diagnosticAlertMessage(alert: {
  code: string;
  route: string;
  platform: string;
  version: string;
  correlationId: string;
  frames: readonly string[];
}): Markup {
  return tgJoin([
    tg`<b>Error</b>`,
    tg`Code: ${alert.code}`,
    tg`Area: ${alert.route}`,
    tg`Platform: ${alert.platform}`,
    tg`Build: ${alert.version}`,
    tg`Reference: ${alert.correlationId}`,
    alert.frames.length ? tg`Source: ${alert.frames.join(", ")}` : null,
    tg`Repeated reports are grouped for one hour. Private reports remain available for up to 30 days.`,
  ]);
}

// ── Bot replies ─────────────────────────────────────────────────────────────

export function helpMessage(trust: TelegramTrust): Markup {
  return tgJoin([
    tg`<b>threads. management</b>`,
    tg``,
    tg`/users: people, roles, access, blocking, codes and devices`,
    tg`/add_user Name | Phone | Email`,
    tg`/edit_user USER | Name | Phone | Email`,
    tg`/block_user USER, /unblock_user USER, /reset_user USER`,
    tg`/code USER: create a sign-in code`,
    tg`/codes: who is signing in now`,
    tg`/devices USER, /revoke_device USER | Device ID`,
    tg`/history: who changed what`,
    tg`/logs: failures`,
    tg`/status, /whoami`,
    trust === "developer"
      ? tg`/setup MOBILE: the first account, on an empty database only`
      : null,
    tg``,
    tg`USER is a phone number, email or ID. Write - for a blank phone or email, and \\| for a literal |.`,
    tg`Every change asks you to confirm. Stock changes stay in the app.`,
  ]);
}

export function commandGuide(name: TelegramCommandName): Markup {
  switch (name) {
    case "setup":
      return tg`<b>First account</b>\n/setup MOBILE\n\nExample: /setup +919876543210\nOnly on an empty database. Makes the developer account and sends its code to this chat.`;
    case "add_user":
      return tg`<b>Add staff</b>\n/add_user Full name | Phone | Email\n\nExample: /add_user Ravi Kumar | +919876543210 | -\nWrite - for a blank phone or email; one of them is needed. New staff see nothing until an area is opened for them.`;
    case "edit_user":
      return tg`<b>Edit a person</b>\n/edit_user USER | Name | Phone | Email\n\nExample: /edit_user +919876543210 | Ravi Kumar | +919876543210 | -\nWrite - to blank a phone or email. A changed phone or email signs them out everywhere.`;
    case "block_user":
    case "unblock_user":
    case "reset_user":
    case "devices":
    case "code":
      return tg`/${name} USER\nUSER is a phone number, email or ID. Or open /users and tap the person.`;
    case "revoke_device":
      return tg`/revoke_device USER | Device ID\nOpen /devices USER to see device IDs.`;
    default:
      return tg`Use /help for the commands and buttons.`;
  }
}

export const whoamiMessage = (actorId: string, trust: TelegramTrust) =>
  tg`Your Telegram ID: <code>${actorId}</code>\n${trust === "developer" ? "Developer, private chat." : "Trusted group."}`;

export const statusMessage = (databaseUp: boolean) =>
  databaseUp
    ? tg`Bot reachable. The business database is responding.`
    : tg`Bot reachable. The business database is not responding: user changes and new sign-in codes need it.`;

export const usersMessage = (count: number) =>
  count
    ? tg`<b>Users</b>\nTap a person, or send /users USER.`
    : tg`No users yet. Run /setup MOBILE in the developer's private chat.`;

const accessLines = (user: AuthUser) =>
  tgJoin([
    ...ACCESS_AREAS.map((area) =>
      bullet(ACCESS_AREA_LABELS[area], ACCESS_LEVEL_LABELS[user.access[area]]),
    ),
    bullet("Delete", user.access.delete ? "On" : "Off"),
  ]);

export function userMessage(user: AuthUser, lastSeenAt?: string): Markup {
  return tgJoin([
    tg`<b>${user.name}</b>`,
    tg`Role: ${USER_ROLE_LABELS[user.role]}`,
    tg`Phone: ${user.phone ?? "Not added"}`,
    tg`Email: ${user.email ?? "Not added"}`,
    tg`Status: ${STATUS_LABELS[user.status]}`,
    tg`Last active: ${lastSeenAt ? dateTime(lastSeenAt) : "Never"}`,
    user.role === "staff" ? tg`Access:` : tg`Access: full`,
    user.role === "staff" ? accessLines(user) : null,
    tg`ID: <code>${user.id}</code>`,
  ]);
}

export const accessMessage = (user: AuthUser) =>
  tgJoin([
    tg`<b>Access for ${user.name}</b>`,
    accessLines(user),
    tg`Tap an area to change it.`,
  ]);

export const levelMessage = (user: AuthUser, area: AccessArea) =>
  tg`<b>${ACCESS_AREA_LABELS[area]} for ${user.name}</b>\nNow: ${ACCESS_LEVEL_LABELS[user.access[area]]}. Choose a level.`;

export function devicesMessage(
  user: AuthUser,
  devices: readonly ManagedDevice[],
): Markup {
  return tgJoin(
    [
      tg`<b>Devices of ${user.name}</b>`,
      ...devices.map((device) =>
        tgJoin([
          tg`<code>${device.label}</code> (${device.platform})`,
          tg`ID: <code>${device.id}</code>`,
          tg`Last active: ${dateTime(device.lastSeenAt)}`,
        ]),
      ),
      devices.length ? null : tg`No signed-in devices.`,
    ],
    "\n\n",
  );
}

export function requestsMessage(
  requests: readonly {
    name: string;
    role: AuthUser["role"];
    phone: string | null;
    deviceLabel: string;
    createdAt: string;
    expiresAt: string;
  }[],
): Markup {
  if (!requests.length) return tg`No one is waiting for a code.`;
  return tgJoin(
    [
      tg`<b>Signing in now</b>`,
      ...requests.map((request) =>
        tgJoin([
          tg`${request.name} (${USER_ROLE_LABELS[request.role]}) ${request.phone ?? ""}`,
          deviceLine(request.deviceLabel),
          tg`Asked ${clock(request.createdAt)}, expires ${clock(request.expiresAt)}`,
        ]),
      ),
    ],
    "\n\n",
  );
}

/** A long entry shows its first changes; the app holds the rest. */
const SHOWN_CHANGES = 12;

export function historyMessage(entries: readonly HistoryEntry[]): Markup {
  if (!entries.length) return tg`No changes recorded in the last 90 days.`;
  return tgJoin(
    entries.map((entry) => {
      const more = entry.changes.length - SHOWN_CHANGES;
      return tgJoin([
        tg`<b>${entry.actorName}</b> ${entry.action} ${entry.title}`,
        tg`${dateTime(entry.at)}${entry.companyName ? `, ${entry.companyName}` : ""}`,
        ...entry.changes
          .slice(0, SHOWN_CHANGES)
          .map((change) =>
            bullet(
              change.field,
              entry.action === "added"
                ? (change.after ?? "blank")
                : `${change.before ?? "blank"} → ${change.after ?? "blank"}`,
            ),
          ),
        more > 0 ? tg`• ${more} more` : null,
      ]);
    }),
    "\n\n",
  );
}

export function logsMessage(page: {
  available: boolean;
  items: readonly {
    code: string;
    platform: string;
    route: string;
    occurrences: number;
    lastSeen: number;
    correlationId: string;
  }[];
}): Markup {
  if (!page.available)
    return tg`Failure logs are unavailable. /history is separate and still works.`;
  if (!page.items.length) return tg`No recent failure logs.`;
  return tgJoin(
    page.items.map((item) =>
      tgJoin([
        tg`<b>${item.code}</b> on ${item.platform}`,
        tg`${item.route}, ${item.occurrences} time(s)`,
        tg`Last seen: ${dateTime(item.lastSeen)}`,
        tg`Reference: <code>${item.correlationId}</code>`,
      ]),
    ),
    "\n\n",
  );
}

// ── Confirmations ───────────────────────────────────────────────────────────

const identityLines = (user: {
  name: string;
  phone: string | null;
  email: string | null;
}) =>
  tg`Name: ${user.name}\nPhone: ${user.phone ?? "Not added"}\nEmail: ${user.email ?? "Not added"}`;

export const proposals = {
  setup: (phone: string) =>
    tg`<b>Create the developer account?</b>\nPhone: ${phone}\nOnly on an empty database. Its code comes to this chat.`,
  add: (user: { name: string; phone: string | null; email: string | null }) =>
    tg`<b>Add staff?</b>\n${identityLines(user)}\nThey see nothing until an area is opened for them.`,
  edit: (
    before: AuthUser,
    after: { name: string; phone: string | null; email: string | null },
  ) =>
    tg`<b>Update ${before.name}?</b>\n${identityLines(after)}\nA changed phone or email signs them out everywhere.`,
  block: (user: AuthUser) =>
    tg`<b>Block ${user.name}?</b>\nThis signs them out everywhere. Their records stay.`,
  unblock: (user: AuthUser) =>
    tg`<b>Unblock ${user.name}?</b>\nThey can sign in again with a new code.`,
  reset: (user: AuthUser) =>
    tg`<b>Reset ${user.name}?</b>\nThis signs them out everywhere. The account stays as it is.`,
  makeAdmin: (user: AuthUser) =>
    tg`<b>Make ${user.name} an admin?</b>\nFull business access in all firms.`,
  makeStaff: (user: AuthUser) =>
    tg`<b>Make ${user.name} staff?</b>\nThey see nothing until an area is opened for them.`,
  level: (user: AuthUser, area: AccessArea, level: AccessLevel) =>
    tg`<b>Set ${ACCESS_AREA_LABELS[area]} to ${ACCESS_LEVEL_LABELS[level]} for ${user.name}?</b>`,
  deleting: (user: AuthUser, on: boolean) =>
    tg`<b>Turn Delete ${on ? "on" : "off"} for ${user.name}?</b>\nDeleting works only in areas with Edit.`,
  code: (user: AuthUser) =>
    tg`<b>Create a sign-in code for ${user.name}?</b>\nIt works once, lasts 10 minutes and replaces any earlier created code.`,
  revoke: (user: AuthUser, device: string) =>
    tg`<b>Remove a device of ${user.name}?</b>\nDevice: <code>${device}</code>\nIt is signed out.`,
};

export const confirmationMessage = (summary: Markup, firstName: string) =>
  tg`${summary}\n\nAsked by ${firstName}. Only they can confirm. Expires in 5 minutes.`;

export const doneMessage = (label: string, firstName: string) =>
  tg`<b>Done:</b> ${label}. By ${firstName}.`;

export function codeSentMessage(
  delivered: boolean,
  destination: "developer" | "group",
): Markup {
  if (!delivered) return tg`The code could not be sent. Create it again.`;
  return destination === "group"
    ? tg`The code was sent to the trusted group.`
    : tg`The code was sent to the developer's private chat.`;
}

export const replies = {
  cancelled: tg`Cancelled. Nothing was changed.`,
  alreadyDone: tg`This was already done. Check /users or /history.`,
  wasCancelled: tg`This was cancelled.`,
  expired: tg`This confirmation expired. Start again to see the current details.`,
  notYours: tg`Only the person who asked can confirm, while they still have control.`,
  notAllowed: tg`Not allowed here. The developer's account is managed only in the developer's private chat.`,
  setupPrivate: tg`/setup works only in the developer's private chat.`,
  setupFirst: tg`Run /setup MOBILE in the developer's private chat first.`,
  setupRefused: tg`Setup runs only on an empty database, or again for the same number before its first sign-in. To sign in later, use /code.`,
  postAsYourself: tg`Post as yourself to use commands. Anonymous admin and channel posts are not accepted.`,
  uncertain: tg`Could not confirm this request. Check /users and /history before trying again.`,
} as const;

/** Button pop-ups are plain text. */
export const toasts = {
  expiredMenu: "This menu expired. Send /help for a fresh menu.",
  tooFast: "Too many requests. Try again shortly.",
} as const;

export function failureMessage(code: ApiCode): Markup {
  switch (code) {
    case "not_found":
      return tg`That person or device was not found. Check /users.`;
    case "invalid_identifier":
      return tg`Enter a valid mobile number or email address.`;
    case "user_identifier_taken":
      return tg`Another user already has this phone number or email.`;
    case "last_admin":
      return tg`At least one active admin is needed. Add or unblock another admin first.`;
    case "user_blocked":
      return tg`Unblock this person first.`;
    case "auth_not_ready":
      return tg`Sign-in is not ready. Check the server setup and /setup.`;
    default:
      return tg`Check the command and try again.`;
  }
}
