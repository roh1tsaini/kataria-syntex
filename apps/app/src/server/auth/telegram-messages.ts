/**
 * Every message text sent to Telegram, as HTML built by `tg`, which escapes
 * each inserted value. Keep copy short, friendly and plain English.
 */
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
  ACCESS_LEVEL_LABELS,
  USER_ROLE_LABELS,
  type AccessArea,
  type AccessLevel,
  type StaffAccess,
} from "@kataria-syntex/shared/access";
import {
  formatLoginCode,
  type AuthUser,
  type UserStatus,
} from "@kataria-syntex/shared/auth-core";
import type { ApiCode } from "@kataria-syntex/shared/errors";
import type { HistoryEntry } from "@kataria-syntex/shared/history";
import { formatPhone } from "@kataria-syntex/shared/phone";
import type { ManagedDevice } from "@kataria-syntex/shared/users";
import type { Notice, NoticePerson } from "../lib/delivery/index";
import type { TelegramInlineButton } from "../lib/telegram";
import { tg, tgJoin, tgMention, type Markup } from "../lib/telegram-html";
import type { TelegramTrust } from "./telegram-authority";
import { telegramCompactId } from "./telegram-input";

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

const SIGN_IN_LABELS: Readonly<Record<UserStatus, string>> = {
  active: "Can sign in",
  disabled: "Blocked (cannot sign in)",
  pending: "Waiting for first sign-in",
};

const PLATFORM_LABELS: Readonly<Record<string, string>> = {
  android: "Android phone",
  web: "Web browser",
  desktop: "Desktop app",
  electron: "Desktop app",
};

function friendlyPlatform(platform: string): string {
  return PLATFORM_LABELS[platform.toLowerCase()] ?? platform;
}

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
    ? tg`<i>Pass it on only after calling them on their saved number:</i> ${formatPhone(person.phone)}`
    : tg`<i>No phone number is saved for them. Make sure who is asking before passing it on.</i>`;
}

export function noticeContent(notice: Notice): {
  message: Markup;
  keyboard?: TelegramInlineButton[][];
} {
  const { person } = notice;
  const now = tg`Time: ${dateTime(Date.now())}`;
  const personId = telegramCompactId(person.id);
  switch (notice.kind) {
    case "sign-in-code":
      return {
        message: tgJoin([
          tg`<b>Sign-in code</b>`,
          codeLine(notice.code),
          personLines(person),
          deviceLine(notice.deviceLabel),
          now,
          expiryLine(notice.expiresAt),
          passOnLine(person),
        ]),
      };
    case "created-code":
      return {
        message: tgJoin([
          tg`<b>Created sign-in code</b>`,
          codeLine(notice.code),
          personLines(person),
          tg`Created by: ${notice.createdBy}`,
          now,
          expiryLine(notice.expiresAt),
          tg`Works once. They enter their phone or email as usual, then this code.`,
          passOnLine(person),
        ]),
      };
    case "setup-code":
      return {
        message: tgJoin([
          tg`<b>Your first sign-in code</b>`,
          codeLine(notice.code),
          expiryLine(notice.expiresAt),
          tg`Open the app, enter this mobile number, and type the code above.`,
          passOnLine(person),
        ]),
      };
    case "new-device":
      return {
        message: tgJoin([
          tg`<b>New device signed in</b>`,
          personLines(person),
          deviceLine(notice.deviceLabel),
          tg`Method: ${notice.method === "QR" ? "QR code" : "Sign-in code"}`,
          now,
          person.role === "developer"
            ? tg`Not you? Tap below to see your devices and remove it.`
            : tg`Not expected? Tap below to block them or sign them out everywhere.`,
        ]),
        keyboard: [
          [
            person.role === "developer"
              ? { text: "📱 Devices", callback_data: `new:devices:${personId}` }
              : {
                  text: "👤 Open person",
                  callback_data: `new:users:${personId}`,
                },
          ],
        ],
      };
    case "code-limit":
      return {
        message: tgJoin([
          tg`<b>Too many sign-in code requests</b>`,
          personLines(person),
          now,
          tg`No more code messages will be sent for up to 15 minutes. If they need to sign in now, tap below to give them a code.`,
        ]),
        keyboard: [
          [
            {
              text: "🔑 Give sign-in code",
              callback_data: `new:code:${personId}`,
            },
          ],
        ],
      };
  }
}

export function noticeMessage(notice: Notice): Markup {
  return noticeContent(notice).message;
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
    tg`This device is temporarily slowed down. No session or account was changed.`,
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
    tg`<b>App problem</b>`,
    tg`Code: ${alert.code}`,
    tg`Area: ${alert.route}`,
    tg`Platform: ${friendlyPlatform(alert.platform)}`,
    tg`Build: ${alert.version}`,
    tg`Reference: ${alert.correlationId}`,
    alert.frames.length ? tg`Source: ${alert.frames.join(", ")}` : null,
    tg`Repeated reports are grouped for one hour. Reports stay available for up to 30 days.`,
  ]);
}

// ── Main menu and first run ─────────────────────────────────────────────────

export function mainMenuMessage(pendingSetup = false): Markup {
  return pendingSetup
    ? tgJoin([
        tg`<b>threads.</b>`,
        tg`Your account is waiting for its first sign-in. Choose an option below.`,
      ])
    : tg`<b>threads.</b>\nChoose what you want to do.`;
}

export const welcomeSetupMessage = () =>
  tgJoin([
    tg`<b>Welcome to threads.</b>`,
    tg`Your account is not set up yet. It takes a minute: share your mobile number and I will send your sign-in code.`,
  ]);

export const databaseDownStartMessage = () =>
  tgJoin([
    tg`<b>Cannot reach the app database right now</b>`,
    tg`Account setup and changes are paused until it comes back. Wait a minute and try again, or check App health.`,
  ]);

// ── People, person card, devices, sign-in requests ──────────────────────────

export const usersMessage = (count: number, page: number, pages: number) => {
  if (!count) return tg`<b>People</b>\nNo one is added yet.`;
  if (pages > 1)
    return tg`<b>People</b> (${count}, page ${page} of ${pages})\nTap a name to open their card.`;
  return tg`<b>People</b> (${count})\nTap a name to open their card.`;
};

export const searchResultsMessage = (query: string, count: number) =>
  count
    ? tg`<b>Matches for "${query}"</b> (${count})\nTap a name to open their card.`
    : tg`No one matched "${query}". Try a different name or phone number.`;

const accessLines = (access: StaffAccess) =>
  tgJoin([
    ...ACCESS_AREAS.map((area) =>
      bullet(ACCESS_AREA_LABELS[area], ACCESS_LEVEL_LABELS[access[area]]),
    ),
    bullet("Delete", access.delete ? "On" : "Off"),
  ]);

export function userMessage(user: AuthUser, lastSeenAt?: string): Markup {
  return tgJoin([
    tg`<b>${user.name}</b>`,
    tg`Role: ${USER_ROLE_LABELS[user.role]}`,
    tg`Phone: ${user.phone ? formatPhone(user.phone) : "Not added"}`,
    tg`Email: ${user.email ?? "Not added"}`,
    tg`Sign-in: ${SIGN_IN_LABELS[user.status]}`,
    tg`Last active: ${lastSeenAt ? dateTime(lastSeenAt) : "Never"}`,
    user.role === "staff"
      ? tg`What they can open:`
      : tg`What they can open: Everything in all firms`,
    user.role === "staff" ? accessLines(user.access) : null,
  ]);
}

export function editMenuMessage(user: AuthUser): Markup {
  return tgJoin([
    tg`<b>Edit ${user.name}</b>`,
    tg`Name: ${user.name}`,
    tg`Phone: ${user.phone ? formatPhone(user.phone) : "Not added"}`,
    tg`Email: ${user.email ?? "Not added"}`,
    tg``,
    tg`What do you want to change? Changing a phone or email signs them out everywhere.`,
  ]);
}

const LEVEL_EXPLANATIONS: Readonly<Record<AccessLevel, string>> = {
  hidden: "They cannot see this area at all.",
  view: "They can look at records, not change them.",
  edit: "They can add and change any record in this area.",
};

/** The buttons under it list every area with its level. */
export function accessDraftMessage(
  userName: string,
  before: StaffAccess,
  after: StaffAccess,
): Markup {
  const changed =
    ACCESS_AREAS.some((area) => before[area] !== after[area]) ||
    before.delete !== after.delete;
  return tgJoin([
    tg`<b>What ${userName} can open</b>`,
    changed
      ? tg`Not saved yet. Tap Save changes when you are done.`
      : tg`Tap an area to change it. Delete works only in areas set to Edit.`,
  ]);
}

export function areaLevelsMessage(
  userName: string,
  area: AccessArea,
  current: AccessLevel,
  levels: readonly AccessLevel[],
): Markup {
  return tgJoin([
    tg`<b>${ACCESS_AREA_LABELS[area]} for ${userName}</b>`,
    tg`Selected now: ${ACCESS_LEVEL_LABELS[current]}`,
    tg``,
    ...levels.map(
      (level) =>
        tg`• <b>${ACCESS_LEVEL_LABELS[level]}:</b> ${LEVEL_EXPLANATIONS[level]}`,
    ),
  ]);
}

export function devicesMessage(
  user: AuthUser,
  devices: readonly ManagedDevice[],
): Markup {
  return tgJoin(
    [
      tg`<b>Devices for ${user.name}</b>`,
      ...devices.map((device) =>
        tgJoin([
          tg`<b>${device.label}</b>`,
          tg`${friendlyPlatform(device.platform)}`,
          tg`Last active: ${dateTime(device.lastSeenAt)}`,
        ]),
      ),
      devices.length ? null : tg`No signed-in devices right now.`,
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
  if (!requests.length) return tg`No one is waiting to sign in right now.`;
  return tgJoin(
    [
      tg`<b>Who is signing in</b>`,
      ...requests.map((request) =>
        tgJoin([
          tg`<b>${request.name}</b> (${USER_ROLE_LABELS[request.role]})${request.phone ? `, ${formatPhone(request.phone)}` : ""}`,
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
  if (!entries.length) return tg`No changes in the last 90 days.`;
  return tgJoin(
    [
      tg`<b>Logs</b>`,
      ...entries.map((entry) => {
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
    ],
    "\n\n",
  );
}

export function healthMessage(
  databaseUp: boolean,
  logs: {
    available: boolean;
    items: readonly {
      code: string;
      platform: string;
      route: string;
      occurrences: number;
      lastSeen: number;
      correlationId: string;
    }[];
  },
): Markup {
  const dbLine = databaseUp
    ? tg`<b>Database:</b> Working normally.`
    : tg`<b>Database:</b> Cannot be reached right now. Wait a minute and tap Refresh.`;
  if (!logs.available) {
    return tgJoin([
      tg`<b>App health</b>`,
      dbLine,
      tg``,
      tg`<b>Recent problems:</b> Problem reports are not switched on right now.`,
    ]);
  }
  if (!logs.items.length) {
    return tgJoin([
      tg`<b>App health</b>`,
      dbLine,
      tg``,
      tg`<b>Recent problems:</b> None.`,
    ]);
  }
  return tgJoin([
    tg`<b>App health</b>`,
    dbLine,
    tg``,
    tg`<b>Recent problems:</b>`,
    ...logs.items.map((item) =>
      tgJoin([
        tg`• <b>${item.code}</b> on ${friendlyPlatform(item.platform)} (${item.occurrences === 1 ? "once" : `${item.occurrences} times`})`,
        tg`Area: ${item.route}, last seen ${dateTime(item.lastSeen)}`,
      ]),
    ),
  ]);
}

// ── Guided question prompts ─────────────────────────────────────────────────

function groupLead(
  trust: TelegramTrust,
  actorId: string,
  firstName: string,
  sentence: string,
): Markup {
  if (trust === "group") {
    return tg`${tgMention(actorId, firstName)}, ${sentence}`;
  }
  return tg`${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
}

export const prompts = {
  setupPhone: (error?: string) =>
    tgJoin([
      tg`<b>Set up your account</b>`,
      error ? tg`${error}` : null,
      tg`What is your mobile number? Tap Share my mobile number below, or type it (for example: 98765 43210).`,
    ]),
  setupContactWrongPerson: () =>
    tgJoin([
      tg`<b>Set up your account</b>`,
      tg`That contact belongs to someone else. Tap Share my mobile number to send your own number, or type it (for example: 98765 43210).`,
    ]),
  addName: (
    trust: TelegramTrust,
    actorId: string,
    firstName: string,
    error?: string,
  ) =>
    tgJoin([
      tg`<b>Add staff (1 of 3)</b>`,
      error ? tg`${error}` : null,
      groupLead(
        trust,
        actorId,
        firstName,
        "what is their full name? (for example: Ravi Kumar)",
      ),
      trust === "group" ? tg`Reply to this message to answer.` : null,
    ]),
  addPhone: (
    trust: TelegramTrust,
    actorId: string,
    firstName: string,
    name: string,
    error?: string,
  ) =>
    tgJoin([
      tg`<b>Add staff (2 of 3)</b>`,
      tg`Name: ${name}`,
      error ? tg`${error}` : null,
      groupLead(
        trust,
        actorId,
        firstName,
        "what is their mobile number? (for example: 98765 43210) You can also skip this if you add an email.",
      ),
      trust === "group" ? tg`Reply to this message to answer.` : null,
    ]),
  addEmail: (
    trust: TelegramTrust,
    actorId: string,
    firstName: string,
    name: string,
    phone: string | null,
    error?: string,
  ) =>
    tgJoin([
      tg`<b>Add staff (3 of 3)</b>`,
      tg`Name: ${name}`,
      tg`Phone: ${phone ? formatPhone(phone) : "Skipped"}`,
      error ? tg`${error}` : null,
      groupLead(
        trust,
        actorId,
        firstName,
        `what is their email address? (for example: ravi@example.com)${phone ? " You can also skip this." : ""}`,
      ),
      trust === "group" ? tg`Reply to this message to answer.` : null,
    ]),
  addPickChange: (draft: {
    name: string;
    phone: string | null;
    email: string | null;
  }) =>
    tgJoin([
      tg`<b>What do you want to change?</b>`,
      tg`Name: ${draft.name}`,
      tg`Phone: ${draft.phone ? formatPhone(draft.phone) : "Not added"}`,
      tg`Email: ${draft.email ?? "Not added"}`,
    ]),
  editField: (
    trust: TelegramTrust,
    actorId: string,
    firstName: string,
    userName: string,
    field: "name" | "phone" | "email",
    currentValue: string | null,
    error?: string,
  ) => {
    const title =
      field === "name"
        ? `Change name for ${userName}`
        : field === "phone"
          ? `Change phone for ${userName}`
          : `Change email for ${userName}`;
    const example =
      field === "name"
        ? "Ravi Kumar"
        : field === "phone"
          ? "98765 43210"
          : "ravi@example.com";
    const question =
      field === "name"
        ? "type the new full name"
        : field === "phone"
          ? "type the new mobile number"
          : "type the new email address";
    const shownValue =
      currentValue === null
        ? "Not added"
        : field === "phone"
          ? formatPhone(currentValue)
          : currentValue;
    return tgJoin([
      tg`<b>${title}</b>`,
      tg`Now: ${shownValue}`,
      field !== "name"
        ? tg`Warning: changing this signs them out everywhere.`
        : null,
      error ? tg`${error}` : null,
      groupLead(
        trust,
        actorId,
        firstName,
        `${question} (for example: ${example}).`,
      ),
      trust === "group" ? tg`Reply to this message to answer.` : null,
    ]);
  },
  findPerson: (
    trust: TelegramTrust,
    actorId: string,
    firstName: string,
    error?: string,
  ) =>
    tgJoin([
      tg`<b>Find a person</b>`,
      error ? tg`${error}` : null,
      groupLead(trust, actorId, firstName, "type their name or phone number."),
      trust === "group" ? tg`Reply to this message to answer.` : null,
    ]),
};

// ── Confirmations ───────────────────────────────────────────────────────────

const identityLines = (user: {
  name: string;
  phone: string | null;
  email: string | null;
}) =>
  tg`Name: ${user.name}\nPhone: ${user.phone ? formatPhone(user.phone) : "Not added"}\nEmail: ${user.email ?? "Not added"}`;

export const proposals = {
  setup: (phone: string) =>
    tg`<b>Set up your account with this number?</b>\nPhone: ${formatPhone(phone)}\nThis creates your main admin account and sends your first sign-in code here.`,
  add: (user: { name: string; phone: string | null; email: string | null }) =>
    tg`<b>Add this staff member?</b>\n${identityLines(user)}\nThey see nothing until you choose what they can open.`,
  edit: (
    before: AuthUser,
    after: { name: string; phone: string | null; email: string | null },
    signsOut: boolean,
  ) =>
    tgJoin([
      tg`<b>Save these details for ${before.name}?</b>`,
      identityLines(after),
      signsOut ? tg`Warning: this will sign them out everywhere.` : null,
    ]),
  accessChanges: (
    userName: string,
    before: StaffAccess,
    after: StaffAccess,
  ) => {
    const lines: Markup[] = [];
    for (const area of ACCESS_AREAS) {
      if (before[area] !== after[area]) {
        lines.push(
          bullet(
            ACCESS_AREA_LABELS[area],
            `${ACCESS_LEVEL_LABELS[before[area]]} → ${ACCESS_LEVEL_LABELS[after[area]]}`,
          ),
        );
      }
    }
    if (before.delete !== after.delete) {
      lines.push(
        bullet(
          "Delete",
          `${before.delete ? "On" : "Off"} → ${after.delete ? "On" : "Off"}`,
        ),
      );
    }
    return tgJoin([
      tg`<b>Save access changes for ${userName}?</b>`,
      ...lines,
      tg`Changes apply right away.`,
    ]);
  },
  block: (user: AuthUser) =>
    tg`<b>Block ${user.name}?</b>\nThey will be signed out everywhere right away. Their records stay.`,
  unblock: (user: AuthUser) =>
    tg`<b>Unblock ${user.name}?</b>\nThey can sign in again with a new code.`,
  reset: (user: AuthUser) =>
    tg`<b>Sign ${user.name} out everywhere?</b>\nAll their devices will be signed out. Their account stays open.`,
  makeAdmin: (user: AuthUser) =>
    tg`<b>Make ${user.name} an admin?</b>\nThey will be able to open and change everything in all firms.`,
  makeStaff: (user: AuthUser) =>
    tg`<b>Make ${user.name} staff?</b>\nThey will see nothing until you choose what they can open.`,
  code: (user: AuthUser) =>
    tg`<b>Give ${user.name} a sign-in code?</b>\nIt works once, lasts 10 minutes and replaces any earlier created code.`,
  revoke: (user: AuthUser, device: string) =>
    tg`<b>Remove this device for ${user.name}?</b>\nDevice: <b>${device}</b>\nIt will be signed out right away.`,
};

export const confirmationMessage = (summary: Markup, firstName: string) =>
  tg`${summary}\n\nAsked by ${firstName}. Only ${firstName} can confirm. Expires in 5 minutes.`;

export const doneMessage = (label: string, firstName: string) =>
  tg`<b>Done:</b> ${label}. By ${firstName}.`;

export function setupDoneNote(phone: string, delivered: boolean): Markup {
  if (!delivered) {
    return tg`Your account is ready, but the code could not be sent. Open Setup again to get a new code.`;
  }
  return tgJoin([
    tg`Your first sign-in code was sent to this chat.`,
    tg`Next: open the app, enter ${formatPhone(phone)}, and type the code.`,
  ]);
}

export function codeSentMessage(
  delivered: boolean,
  destination: "developer" | "group",
): Markup {
  if (!delivered) return tg`The code could not be sent. Try again.`;
  return destination === "group"
    ? tg`The code was sent to the trusted group.`
    : tg`The code was sent to your private chat.`;
}

export const replies = {
  cancelled: tg`Cancelled. Nothing was changed.`,
  leftWithoutSaving: tg`Left without saving. Nothing was changed.`,
  noChanges: tg`Nothing changed.`,
  sameAsBefore: tg`That is the same as before. Nothing changed.`,
  nothingOpen: tg`Nothing is open right now.`,
  alreadyDone: tg`This was already done. Check People or Logs.`,
  wasCancelled: tg`This was already cancelled. Nothing was changed.`,
  expired: tg`This confirmation expired after 5 minutes. Start again to see the latest details.`,
  notFoundConfirm: tg`This confirmation is no longer available. Start again to see the latest details.`,
  draftExpired: tg`That step timed out after 15 minutes. Nothing was saved.`,
  notYours: tg`Only the person who asked can confirm this.`,
  notAllowed: tg`You cannot manage that account from this chat. The main admin's account is managed only in their private chat.`,
  setupPrivate: tg`Account setup only works in the main admin's private chat.`,
  setupFirst: tg`Set up the main admin account first in their private chat.`,
  setupRefused: tg`Account setup is already done. Use People and Give sign-in code to sign in.`,
  setupKeyboardCleared: (phone: string) =>
    tg`Got it: ${formatPhone(phone)}. Please confirm below.`,
  setupKeyboardClosed: tg`Setup stopped. Nothing was changed.`,
  postAsYourself: tg`Please post as yourself to use this bot. Anonymous posts are not accepted.`,
  uncertain: tg`Something went wrong and we could not confirm if this finished. Check People and Logs before trying again.`,
  dbDown: tg`Cannot reach the app database right now. Wait a minute and try again, or check App health.`,
  staffOnlyAccess: tg`Admins already have access to everything. Only staff have per-area access.`,
} as const;

/** Button pop-ups are plain text. */
export const toasts = {
  tooFast: "Too many taps right now. Wait a few seconds and try again.",
  notYourFlow: "Only the person who started this can use these buttons.",
  notYourConfirm: "Only the person who asked can confirm or cancel this.",
  staleStep: "That button is from an earlier step. Use the newest message.",
} as const;

export function failureMessage(code: ApiCode): Markup {
  switch (code) {
    case "not_found":
      return tg`That person or device was not found. Open People to check the latest list.`;
    case "invalid_identifier":
      return tg`That mobile number or email does not look right. Please try again.`;
    case "user_identifier_taken":
      return tg`Another account already has that phone number or email.`;
    case "last_admin":
      return tg`You need at least one active admin. Add or unblock another admin first.`;
    case "user_blocked":
      return tg`Unblock this person first before giving them a sign-in code.`;
    case "auth_not_ready":
      return tg`Sign-in is not ready yet. Make sure the main admin account is set up and active.`;
    default:
      return tg`Could not finish that. Go back and try again.`;
  }
}
