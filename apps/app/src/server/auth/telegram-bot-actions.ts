import { array, boolean, number, object, string } from "zod";
import { WORK_ROLE_PERMISSION_CATALOG } from "@kataria-syntex/shared/work-role-core";
import type { WorkPermission } from "@kataria-syntex/shared/work-role-core";
import {
  workRoleInputSchema,
  workRoleUpdateInputSchema,
} from "@kataria-syntex/shared/work-role";
import type { UpdateStaffInput } from "@kataria-syntex/shared/auth";
import type { WorkRole } from "@kataria-syntex/shared/work-role";
import type { TelegramActionInput } from "../db/telegram-admin";
import {
  createStaff,
  updateStaff,
  revokeDevice,
  staffCreateAction,
  staffUpdateAction,
  staffResetAction,
  staffDeviceRevokeAction,
} from "./staff";
import {
  staffCreateInputSchema,
  staffUpdateInputSchema,
  staffIdSchema,
} from "./staff-inputs";
import { resetStaffAccess } from "./staff-login";
import {
  createWorkRole,
  updateWorkRole,
  listWorkRoles,
  workRoleCreateAction,
  workRoleUpdateAction,
} from "./work-roles";
import {
  addTelegramAdmin,
  removeTelegramAdmin,
  telegramAdminAction,
} from "./telegram-admins";
import { isTelegramPrimaryOwner } from "./telegram-authority";
import { AuthorizationError, AuthFlowError } from "./errors";
import { telegramFields, type TelegramCommandName } from "./telegram-input";
import {
  botManagementActor,
  botPropose,
  botReply,
  botStaff,
  type BotContext,
} from "./telegram-bot-common";
import { botRoleDescription, BOT_PERMISSION_HELP } from "./telegram-bot-views";

const permissionAliases: Record<string, WorkPermission> = {
  view: "stock.view",
  orders_view: "orders.view",
  orders: "orders.manage",
  receipts: "receipts.manage",
  jobwork: "job_work.manage",
  settle: "job_work.settle",
  masters: "masters.manage",
  packing: "packing.manage",
  challans: "challans.manage",
  restore: "history.restore",
  pvc: "pvc.manage",
};
function permissions(value: string) {
  const lower = value.trim().toLowerCase();
  if (lower === "all")
    return {
      permissions: [...WORK_ROLE_PERMISSION_CATALOG],
      allWorkPermissions: true,
    };
  if (lower === "none") return { permissions: [], allWorkPermissions: false };
  const selected: WorkPermission[] = [];
  for (const word of lower.split(",")) {
    const key = word.trim();
    if (!Object.hasOwn(permissionAliases, key))
      throw new AuthFlowError("invalid_request");
    const permission = permissionAliases[key];
    if (!permission) throw new AuthFlowError("invalid_request");
    selected.push(permission);
  }
  return { permissions: selected, allWorkPermissions: false };
}

export function botCommandGuide(name: TelegramCommandName): string {
  switch (name) {
    case "add_staff":
      return "Add staff\n/add_staff Full name | username | mobile | email or - | role name\n\nExample: /add_staff Ravi Kumar | ravi.kumar | +919876543210 | - | Packing\nUse /roles to see the available work roles. A confirmation appears before creation.";
    case "edit_staff":
      return "Edit staff\n/edit_staff USER | name=Full name | username=new.username | mobile=+919876543210 | email=- | role=Role name\n\nInclude only fields you want to change. USER can be their current username, mobile or email. Use - to remove optional email.";
    case "assign_role":
      return "Assign work role\n/assign_role USER | Role name\nOr open /staff and choose Change work role.";
    case "disable_staff":
    case "enable_staff":
    case "reset_staff":
    case "devices":
    case "code":
      return `/${name} USER\nUse their username, mobile or email, or open /staff and select the person.`;
    case "revoke_device":
      return "/revoke_device USER | Device ID\nFor buttons showing the person's devices, use /devices USER.";
    case "add_role":
      return `Add work role\n/add_role Name | all\n/add_role Name | view,receipts,jobwork,masters,restore\n\n${BOT_PERMISSION_HELP}\nUse none for a role with no work access. Account/security administration is never a work permission.`;
    case "edit_role":
      return `Edit a reusable work role\n/edit_role Current role name | name=New name | permissions=view,receipts\nInclude only changes needed. Use all or none for permissions.\n\n${BOT_PERMISSION_HELP}\nChanges affect everyone assigned the role without signing them out.`;
    case "allow":
      return "Allow a Telegram administrator\n/allow NUMERIC_ID\nOr reply /allow to their message in this group.\n\nThey receive full staff, role, code and log management. Owner recovery stays with the primary owner. Only the primary owner can allow/remove administrators.";
    case "remove_admin":
      return "/remove_admin NUMERIC_ID\nRemoves command authority and invalidates their pending confirmations. Group-message access is controlled separately by group membership.";
    default:
      return "Use /help for management commands and buttons.";
  }
}

async function roleByReference(
  context: BotContext,
  reference: string,
): Promise<WorkRole> {
  const roles = await listWorkRoles(context.db, botManagementActor(context));
  const key = reference.normalize("NFKC").trim().toLowerCase();
  const role = roles.find(
    (row) =>
      row.id === key ||
      row.name.toLowerCase() === key ||
      (key === "all" && row.allWorkPermissions),
  );
  if (!role) throw new AuthFlowError("not_found", 404);
  return role;
}

export async function botAssignRole(
  context: BotContext,
  staffReference: string,
  roleReference: string,
): Promise<void> {
  // The staff lookup and the role list are independent reads.
  const [person, role] = await Promise.all([
    botStaff(context, staffReference),
    roleByReference(context, roleReference),
  ]);
  await botPropose(
    context,
    staffUpdateAction(person.id, { workRoleId: role.id }),
    `Assign ${person.name} to ${role.name}?\n${botRoleDescription(role)}\nThis reusable role's live permissions apply, including future edits.`,
  );
}

export async function botStaffStatus(
  context: BotContext,
  reference: string,
  status: "active" | "disabled",
): Promise<void> {
  const person = await botStaff(context, reference);
  await botPropose(
    context,
    staffUpdateAction(person.id, { status }),
    `${status === "active" ? "Activate" : "Disable"} ${person.name}?\n${status === "disabled" ? "This ends their sessions and blocks sign-in." : "Their assigned work role will apply when they sign in."}`,
  );
}

export async function botResetStaff(
  context: BotContext,
  reference: string,
): Promise<void> {
  const person = await botStaff(context, reference);
  await botPropose(
    context,
    staffResetAction(person.id),
    `Reset ${person.name}'s access?\nThis signs them out everywhere and invalidates pending codes. Account status stays unchanged.`,
  );
}

export async function botRevokeDevice(
  context: BotContext,
  reference: string,
  deviceId: string,
): Promise<void> {
  const person = await botStaff(context, reference);
  await botPropose(
    context,
    staffDeviceRevokeAction(person.id, deviceId),
    `Revoke the selected device for ${person.name}?\nDevice ID: ${deviceId}\nEarlier access from that device will stop working.`,
  );
}

export async function botSetRolePermissions(
  context: BotContext,
  roleReference: string,
  all: boolean,
): Promise<void> {
  const role = await roleByReference(context, roleReference);
  await botPropose(
    context,
    workRoleUpdateAction(role.id, {
      name: role.name,
      permissions: all ? [...WORK_ROLE_PERMISSION_CATALOG] : [],
      allWorkPermissions: all,
      version: role.version,
    }),
    `${all ? "Grant all work permissions" : "Remove all work access"} for ${role.name}?\nThis applies to everyone assigned this role. It never grants owner/account administration.`,
  );
}

export async function botChangeAdmin(
  context: BotContext,
  telegramId: string,
  enabled: boolean,
): Promise<void> {
  if (!isTelegramPrimaryOwner(context.env, context.actor))
    throw new AuthorizationError();
  if (Number(telegramId) === Number(context.env.TELEGRAM_ADMIN_ID)) {
    await botReply(
      context,
      "The primary owner is always allowed and cannot be added or removed as another administrator.",
    );
    return;
  }
  const action = telegramAdminAction(context.env, telegramId, enabled);
  await botPropose(
    context,
    action,
    `${enabled ? "Allow" : "Remove"} Telegram administrator ${telegramId}?\n${enabled ? "They can manage staff, roles, delivery codes and logs. Owner recovery stays with you." : "Command authority and pending confirmations will be removed. Group membership controls who can read group messages."}`,
  );
}

export async function botPrepareCommand(
  context: BotContext,
  name: TelegramCommandName,
  argument: string,
  replyUserId?: number,
): Promise<boolean> {
  if (
    ![
      "add_staff",
      "edit_staff",
      "assign_role",
      "disable_staff",
      "enable_staff",
      "reset_staff",
      "revoke_device",
      "add_role",
      "edit_role",
      "allow",
      "remove_admin",
    ].includes(name)
  )
    return false;
  const fields = telegramFields(argument);
  const first = fields[0] ?? "";
  if (!first && !(name === "allow" && replyUserId)) {
    await botReply(context, botCommandGuide(name));
    return true;
  }
  if (name === "add_staff") {
    if (fields.length !== 5) throw new AuthFlowError("invalid_request");
    const role = await roleByReference(context, fields[4] ?? "");
    const input = staffCreateInputSchema.parse({
      name: first,
      username: fields[1],
      phone: fields[2],
      email: fields[3] === "-" ? null : fields[3],
      workRoleId: role.id,
    });
    await botPropose(
      context,
      staffCreateAction(input),
      `Create staff account?\nName: ${input.name}\nUsername: ${input.username}\nMobile: ${input.phone}\nEmail: ${input.email ?? "Not added"}\nWork role: ${role.name}\nStaff request their sign-in code automatically in the app.`,
    );
    return true;
  }
  if (name === "edit_staff") {
    const person = await botStaff(context, first);
    const raw: Record<string, string | null> = {};
    for (const field of fields.slice(1)) {
      const separator = field.indexOf("=");
      const label = field.slice(0, separator).trim().toLowerCase();
      const key =
        label === "mobile" ? "phone" : label === "role" ? "workRoleId" : label;
      if (
        separator < 1 ||
        !["name", "username", "phone", "email", "workRoleId"].includes(key) ||
        key in raw
      )
        throw new AuthFlowError("invalid_request");
      const value = field.slice(separator + 1).trim();
      raw[key] =
        key === "email" && value === "-"
          ? null
          : key === "workRoleId"
            ? (await roleByReference(context, value)).id
            : value;
    }
    const input: UpdateStaffInput = staffUpdateInputSchema.parse(raw);
    await botPropose(
      context,
      staffUpdateAction(person.id, input),
      `Update ${person.name}?\n${Object.entries(raw)
        .map(
          ([key, value]) =>
            `${key === "workRoleId" ? "Work role ID" : key}: ${value ?? "Not added"}`,
        )
        .join("\n")}`,
    );
    return true;
  }
  if (name === "assign_role") {
    if (fields.length !== 2) throw new AuthFlowError("invalid_request");
    await botAssignRole(context, first, fields[1] ?? "");
    return true;
  }
  if (name === "disable_staff" || name === "enable_staff") {
    await botStaffStatus(
      context,
      first,
      name === "enable_staff" ? "active" : "disabled",
    );
    return true;
  }
  if (name === "reset_staff") {
    await botResetStaff(context, first);
    return true;
  }
  if (name === "revoke_device") {
    if (fields.length !== 2) throw new AuthFlowError("invalid_request");
    await botRevokeDevice(context, first, fields[1] ?? "");
    return true;
  }
  if (name === "add_role") {
    if (fields.length !== 2) throw new AuthFlowError("invalid_request");
    const input = workRoleInputSchema.parse({
      name: first,
      ...permissions(fields[1] ?? ""),
    });
    await botPropose(
      context,
      workRoleCreateAction(input),
      `Create reusable work role ${input.name}?\n${input.allWorkPermissions ? "All work permissions" : input.permissions.join(", ") || "No work access"}\nAccount/security administration stays separate.`,
    );
    return true;
  }
  if (name === "edit_role") {
    const role = await roleByReference(context, first);
    const input = {
      name: role.name,
      permissions: role.permissions,
      allWorkPermissions: role.allWorkPermissions,
      version: role.version,
    };
    const seen = new Set<string>();
    for (const field of fields.slice(1)) {
      const separator = field.indexOf("=");
      const key = field.slice(0, separator).trim().toLowerCase();
      const value = field.slice(separator + 1).trim();
      if (
        separator < 1 ||
        !["name", "permissions"].includes(key) ||
        seen.has(key)
      )
        throw new AuthFlowError("invalid_request");
      seen.add(key);
      if (key === "name") input.name = value;
      else Object.assign(input, permissions(value));
    }
    if (!seen.size) throw new AuthFlowError("invalid_request");
    await botPropose(
      context,
      workRoleUpdateAction(role.id, input),
      `Update reusable role ${role.name}?\nNew name: ${input.name}\n${input.allWorkPermissions ? "All work permissions" : input.permissions.join(", ") || "No work access"}\nThis affects everyone assigned the role.`,
    );
    return true;
  }
  if (name === "allow" || name === "remove_admin") {
    await botChangeAdmin(
      context,
      first || String(replyUserId ?? ""),
      name === "allow",
    );
    return true;
  }
  return false;
}

/** Only schema-validated stored actions reach the shared management operations. */
export async function botExecuteAction(
  context: BotContext,
  nonce: string,
  action: TelegramActionInput,
): Promise<void> {
  const actor = botManagementActor(context, nonce);
  switch (action.kind) {
    case "staff.create": {
      const value = object({ input: staffCreateInputSchema })
        .strict()
        .parse(action.payload);
      await createStaff(context.db, actor, value.input);
      return;
    }
    case "staff.update": {
      const value = object({
        staffId: staffIdSchema,
        input: staffUpdateInputSchema,
      })
        .strict()
        .parse(action.payload);
      await updateStaff(context.db, actor, value.staffId, value.input);
      return;
    }
    case "staff.reset": {
      const value = object({ staffId: staffIdSchema })
        .strict()
        .parse(action.payload);
      await resetStaffAccess(context.db, actor, value.staffId);
      return;
    }
    case "device.revoke": {
      const value = object({ staffId: staffIdSchema, deviceId: staffIdSchema })
        .strict()
        .parse(action.payload);
      await revokeDevice(
        context.db,
        actor,
        value.staffId,
        value.deviceId,
        true,
      );
      return;
    }
    case "role.create": {
      const input = workRoleInputSchema.parse(action.payload);
      await createWorkRole(context.db, actor, input);
      return;
    }
    case "role.update": {
      const value = object({
        roleId: staffIdSchema,
        name: string(),
        permissions: array(string()),
        allWorkPermissions: boolean(),
        version: number(),
      })
        .strict()
        .parse(action.payload);
      const { roleId, ...raw } = value;
      await updateWorkRole(
        context.db,
        actor,
        roleId,
        workRoleUpdateInputSchema.parse(raw),
      );
      return;
    }
    case "admin.add":
    case "admin.remove": {
      const value = object({ telegramId: string() })
        .strict()
        .parse(action.payload);
      if (action.kind === "admin.add")
        await addTelegramAdmin(
          context.db,
          actor,
          context.env,
          value.telegramId,
        );
      else
        await removeTelegramAdmin(
          context.db,
          actor,
          context.env,
          value.telegramId,
        );
      return;
    }
  }
}
