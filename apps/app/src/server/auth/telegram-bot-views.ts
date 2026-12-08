import { WORK_ROLE_PERMISSION_CATALOG } from "@kataria-syntex/shared/work-role-core";
import { MANAGEMENT_ACTION_LABELS } from "@kataria-syntex/shared/security-admin-core";
import type { WorkRole } from "@kataria-syntex/shared/work-role";
import type { TelegramInlineButton } from "../lib/telegram";
import { managementRead } from "./management";
import { listStaff, staffDevices } from "./staff";
import { activeStaffCodes } from "./staff-login";
import { listWorkRoles } from "./work-roles";
import { listTelegramAdmins } from "./telegram-admins";
import { listManagementEvents } from "./management-events";
import { listDiagnostics } from "../lib/diagnostics";
import {
  botManagementActor,
  botReply,
  botStaff,
  type BotContext,
} from "./telegram-bot-common";
import {
  telegramButtonLabel,
  telegramCompactId,
  telegramCompactHash,
} from "./telegram-input";
import { AuthFlowError, AuthorizationError } from "./errors";
import { isTelegramPrimaryOwner } from "./telegram-authority";

const back: TelegramInlineButton[] = [
  { text: "Main menu", callback_data: "menu:help" },
];
const expiryTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const permissionNames = {
  "stock.view": "View stock",
  "orders.view": "View orders",
  "orders.manage": "Orders",
  "receipts.manage": "Receipts",
  "job_work.manage": "Job work",
  "job_work.settle": "Settle or reopen worker responsibility",
  "masters.manage": "Reference lists",
  "packing.manage": "Manage packing",
  "challans.manage": "Manage challans",
  "history.restore": "Restore history",
  "pvc.manage": "Manage PVC tubes",
} as const;
export function botRoleDescription(role: WorkRole): string {
  return role.allWorkPermissions
    ? "All work permissions"
    : role.permissions
        .map((permission) => permissionNames[permission])
        .join(", ") || "No work access";
}

export async function botStaffList(
  context: BotContext,
  cursor?: string,
): Promise<void> {
  const page = await managementRead(
    context.db,
    botManagementActor(context),
    (tx) => listStaff(tx, cursor, 10),
  );
  const keyboard: TelegramInlineButton[][] = page.staff.map((person) => [
    {
      text: telegramButtonLabel(`${person.name} · ${person.status}`),
      callback_data: `staff:${telegramCompactId(person.id)}`,
    },
  ]);
  if (page.nextCursor)
    keyboard.push([
      {
        text: "More staff",
        callback_data: `staff-page:${telegramCompactId(page.nextCursor)}`,
      },
    ]);
  keyboard.push(
    [{ text: "Add staff", callback_data: "guide:add_staff" }],
    back,
  );
  await botReply(
    context,
    page.staff.length
      ? "Staff\nSelect a person, or send /staff USER using their username, mobile or email."
      : "No staff accounts yet. Add staff using the button below.",
    keyboard,
  );
}

export async function botStaffDetails(
  context: BotContext,
  reference: string,
): Promise<void> {
  const person = await botStaff(context, reference);
  const id = telegramCompactId(person.id);
  await botReply(
    context,
    [
      `${person.name} · ${person.username}`,
      `Mobile: ${person.phone}`,
      `Email: ${person.email ?? "Not added"}`,
      `Role: ${person.workRoleName ?? "No work role"}`,
      `Account: ${person.status}`,
    ].join("\n"),
    [
      [
        { text: "Edit details", callback_data: `edit-staff:${id}` },
        { text: "Change work role", callback_data: `roles-for:${id}:0` },
      ],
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
  const page = await activeStaffCodes(
    context.db,
    botManagementActor(context),
    context.env.TOTP_ENCRYPTION_KEY,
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
          .map(
            (row) =>
              `${row.name}${row.username ? ` · ${row.username}` : ""}\nDevice: ${row.deviceLabel}\nRequest: ${row.requestId.slice(0, 8)}\nCode: ${row.code}\nExpires ${expiryTime.format(new Date(row.expiresAt))} IST (original expiry)`,
          )
          .join("\n\n")
      : "No pending sign-in codes. Staff enter their details in the app to request one automatically.",
    keyboard,
  );
}

export async function botDeviceList(
  context: BotContext,
  staffId: string,
  cursor?: string,
): Promise<void> {
  const person = await botStaff(context, staffId);
  const page = await managementRead(
    context.db,
    botManagementActor(context),
    (tx) => staffDevices(tx, person.id, cursor, 10),
  );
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
  keyboard.push([{ text: "Back to staff", callback_data: `staff:${id}` }]);
  await botReply(
    context,
    `${person.name}'s devices\n\n${page.devices.length ? page.devices.map((device) => `${device.label} · ${device.platform}${device.revokedAt ? " · Revoked" : ""}\nLast active: ${device.lastSeenAt}`).join("\n\n") : "No devices found."}`,
    keyboard,
  );
}

export async function botRoleList(
  context: BotContext,
  offset = 0,
  staffId?: string,
): Promise<void> {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000)
    throw new AuthFlowError("invalid_request");
  const roles = await listWorkRoles(context.db, botManagementActor(context));
  const page = roles.slice(offset, offset + 10);
  const keyboard: TelegramInlineButton[][] = page.map((role) => [
    {
      text: telegramButtonLabel(role.name),
      callback_data: staffId
        ? `a:${telegramCompactId(staffId)}:${telegramCompactId(role.id)}`
        : `role:${telegramCompactId(role.id)}`,
    },
  ]);
  if (roles.length > offset + 10)
    keyboard.push([
      {
        text: "More work roles",
        callback_data: staffId
          ? `roles-for:${telegramCompactId(staffId)}:${offset + 10}`
          : `role-page:${offset + 10}`,
      },
    ]);
  keyboard.push(
    [{ text: "Add work role", callback_data: "guide:add_role" }],
    back,
  );
  await botReply(
    context,
    `${staffId ? "Choose a reusable work role for this staff member." : "Work roles"}\n\n${page.map((role) => `${role.name}: ${botRoleDescription(role)}`).join("\n") || "No work roles yet."}\n\nWork roles never grant account or owner-login management.`,
    keyboard,
  );
}

export async function botRoleDetails(
  context: BotContext,
  roleId: string,
): Promise<void> {
  const role = (
    await listWorkRoles(context.db, botManagementActor(context))
  ).find((row) => row.id === roleId);
  if (!role) throw new AuthFlowError("not_found", 404);
  const id = telegramCompactId(role.id);
  await botReply(
    context,
    `${role.name}\n${botRoleDescription(role)}\nVersion ${role.version}\n\nChanges apply to everyone assigned this role; staff stay signed in.`,
    [
      [{ text: "Edit name or permissions", callback_data: `edit-role:${id}` }],
      [
        { text: "All work permissions", callback_data: `role-all:${id}` },
        { text: "No work access", callback_data: `role-none:${id}` },
      ],
      back,
    ],
  );
}

export async function botAdminList(
  context: BotContext,
  cursor?: string,
): Promise<void> {
  const page = await listTelegramAdmins(
    context.db,
    botManagementActor(context),
    context.env,
    cursor,
  );
  const keyboard: TelegramInlineButton[][] = page.admins
    .filter((row) => row.enabled)
    .slice(0, 10)
    .map((row) => [
      {
        text: `Remove ${row.telegramId}`,
        callback_data: `remove-admin:${row.telegramId}`,
      },
    ]);
  if (page.nextCursor)
    keyboard.push([
      {
        text: "More administrators",
        callback_data: `admin-page:${page.nextCursor}`,
      },
    ]);
  keyboard.push(
    [{ text: "Allow administrator", callback_data: "guide:allow" }],
    back,
  );
  await botReply(
    context,
    `Primary owner: ${page.primaryOwnerId}\nOwner recovery stays with this ID.\n\n${page.admins.length ? page.admins.map((row) => `${row.telegramId} · ${row.enabled ? "Allowed" : "Removed"}`).join("\n") : "No other Telegram administrators."}\n\nOnly the primary owner manages this allowlist. Group readers have no command authority.`,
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
          .map(
            (event) =>
              `${MANAGEMENT_ACTION_LABELS[event.action]}\nTarget: ${event.subjectId}\nBy ${event.actorSource === "telegram" ? "Telegram" : "app owner"} ${event.actorId}\n${event.at}`,
          )
          .join("\n\n")
      : "No management changes recorded yet.",
    keyboard,
  );
}

/** Shown only when the owner authority recheck cannot reach TiDB. */
const DIAGNOSTIC_AUTHORITY_WARNING =
  "Database unreachable; owner authority could not be re-verified.";

/**
 * The primary owner goes through the same database authority recheck as any
 * other administrator: the configured owner account must still be an active
 * super admin in TiDB. A rejected or changed account always fails closed. Only
 * a TiDB read that cannot answer at all falls back to the D1 diagnostics store,
 * and only for the primary Telegram owner, so /logs still works in an outage.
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
              `${item.code} · ${item.platform}\n${item.route} · ${item.occurrences} occurrence(s)\nLast seen: ${new Date(item.lastSeen).toISOString()}\nReference: ${item.correlationId}`,
          )
          .join("\n\n")
      : "No recent failure logs.";
  await botReply(context, warning ? `${warning}\n\n${text}` : text, keyboard);
}

export const BOT_PERMISSION_HELP = WORK_ROLE_PERMISSION_CATALOG.map(
  (permission) =>
    `${permission === "orders.view" ? "orders_view" : permission === "orders.manage" ? "orders" : permission === "job_work.settle" ? "settle" : permission.split(".")[0] === "stock" ? "view" : permission.split(".")[0] === "job_work" ? "jobwork" : permission.split(".")[0] === "history" ? "restore" : permission.split(".")[0]} = ${permissionNames[permission]}`,
).join("; ");
