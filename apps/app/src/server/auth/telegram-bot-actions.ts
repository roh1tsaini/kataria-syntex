import { object, string } from "zod";
import type { TelegramActionInput } from "../db/telegram-admin";
import { normalizePhone } from "../lib/phone";
import {
  createUser,
  deviceRevokeAction,
  resetUserAccess,
  revokeManagedDevice,
  updateUser,
  userCreateAction,
  userResetAction,
  userUpdateAction,
} from "./staff";
import {
  requireUserId,
  userCreateInputSchema,
  userIdSchema,
  userUpdateInputSchema,
} from "./staff-inputs";
import { startOwnerSetupInTx } from "./owner-setup";
import { configuredOwnerId } from "./authority";
import { managementMutation } from "./management";
import { AuthFlowError } from "./errors";
import { telegramFields, type TelegramCommandName } from "./telegram-input";
import {
  botManagementActor,
  botPropose,
  botReply,
  botUser,
  type BotContext,
} from "./telegram-bot-common";

const MUTATING_COMMANDS: readonly TelegramCommandName[] = [
  "setup",
  "add_user",
  "edit_user",
  "disable_user",
  "enable_user",
  "reset_user",
  "revoke_device",
];

export function botCommandGuide(name: TelegramCommandName): string {
  switch (name) {
    case "setup":
      return "Owner setup\n/setup MOBILE\n\nExample: /setup +919876543210\nRuns only on an empty database. Creates the owner account and sends an 8-digit code to this private chat. A confirmation appears before creation.";
    case "add_user":
      return "Add user\n/add_user Full name | Mobile | Email or -\n\nExample: /add_user Ravi Kumar | +919876543210 | -\nEmail is optional. Run /setup MOBILE first. The user can sign in immediately with a code. A confirmation appears before creation.";
    case "edit_user":
      return "Edit user\n/edit_user USER | Name | Mobile | Email or -\n\nExample: /edit_user +919876543210 | Ravi Kumar | +919876543210 | ravi@example.com\nUse - to remove email. USER can be a mobile, email or user ID. Works for the owner too.";
    case "disable_user":
    case "enable_user":
    case "reset_user":
    case "devices":
    case "code":
      return `/${name} USER\nUse their mobile, email or user ID, or open /users and select the person.`;
    case "revoke_device":
      return "/revoke_device USER | Device ID\nOpen /devices USER to see device IDs.";
    default:
      return "Use /help for management commands and buttons.";
  }
}

export async function botUserStatus(
  context: BotContext,
  reference: string,
  status: "active" | "disabled",
): Promise<void> {
  const person = await botUser(context, reference);
  await botPropose(
    context,
    userUpdateAction(person.id, { status }),
    `${status === "active" ? "Activate" : "Disable"} ${person.name}?\n${status === "disabled" ? "This signs them out everywhere, revokes devices and invalidates pending sign-in codes." : "They can sign in again with a new code."}`,
  );
}

export async function botResetUser(
  context: BotContext,
  reference: string,
): Promise<void> {
  const person = await botUser(context, reference);
  await botPropose(
    context,
    userResetAction(person.id),
    `Reset ${person.name}'s access?\nThis signs them out everywhere, revokes devices and invalidates pending sign-in codes. Account status stays unchanged.`,
  );
}

export async function botRevokeDevice(
  context: BotContext,
  reference: string,
  deviceId: string,
): Promise<void> {
  const person = await botUser(context, reference);
  await botPropose(
    context,
    deviceRevokeAction(person.id, deviceId),
    `Revoke the selected device for ${person.name}?\nDevice ID: ${deviceId}\nEarlier access from that device will stop working and pending sign-in codes are invalidated.`,
  );
}

export async function botPrepareCommand(
  context: BotContext,
  name: TelegramCommandName,
  argument: string,
): Promise<boolean> {
  if (!MUTATING_COMMANDS.includes(name)) return false;
  const fields = telegramFields(argument);
  const first = fields[0] ?? "";
  if (!first) {
    await botReply(context, botCommandGuide(name));
    return true;
  }
  if (name === "setup") {
    if (fields.length !== 1) throw new AuthFlowError("invalid_request");
    const phone = normalizePhone(first);
    if (!phone) throw new AuthFlowError("invalid_identifier");
    await botPropose(
      context,
      { kind: "owner.otp.issue", payload: { phone } },
      `Create the owner account for ${phone} and send a setup code?\n/setup runs only on an empty database. The code is sent only to this private chat.`,
    );
    return true;
  }
  if (name === "add_user") {
    if (fields.length < 2 || fields.length > 3)
      throw new AuthFlowError("invalid_request");
    const input = userCreateInputSchema.parse({
      name: fields[0],
      phone: fields[1],
      ...(fields[2] !== undefined
        ? { email: fields[2] === "-" ? null : fields[2] }
        : {}),
    });
    if (!(await configuredOwnerId(context.db))) {
      await botReply(
        context,
        "Run /setup MOBILE first. Add users only after owner setup.",
      );
      return true;
    }
    await botPropose(
      context,
      userCreateAction(input),
      `Create user?\nName: ${input.name}\nMobile: ${input.phone}\nEmail: ${input.email ?? "Not added"}\nThey can sign in immediately with a code.`,
    );
    return true;
  }
  if (name === "edit_user") {
    if (fields.length < 3 || fields.length > 4)
      throw new AuthFlowError("invalid_request");
    const person = await botUser(context, first);
    const input = userUpdateInputSchema.parse({
      name: fields[1],
      phone: fields[2],
      ...(fields[3] !== undefined
        ? { email: fields[3] === "-" ? null : fields[3] }
        : {}),
    });
    await botPropose(
      context,
      userUpdateAction(person.id, input),
      `Update ${person.name}?\nName: ${input.name ?? person.name}\nMobile: ${input.phone ?? person.phone}\nEmail: ${input.email === undefined ? (person.email ?? "Not added") : (input.email ?? "Not added")}`,
    );
    return true;
  }
  if (name === "disable_user" || name === "enable_user") {
    await botUserStatus(
      context,
      first,
      name === "enable_user" ? "active" : "disabled",
    );
    return true;
  }
  if (name === "reset_user") {
    await botResetUser(context, first);
    return true;
  }
  if (name === "revoke_device") {
    if (fields.length !== 2) throw new AuthFlowError("invalid_request");
    await botRevokeDevice(context, first, requireUserId(fields[1]));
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
    case "user.create": {
      const value = object({ input: userCreateInputSchema })
        .strict()
        .parse(action.payload);
      await createUser(context.db, actor, value.input);
      return;
    }
    case "user.update": {
      const value = object({
        userId: userIdSchema,
        input: userUpdateInputSchema,
      })
        .strict()
        .parse(action.payload);
      await updateUser(context.db, actor, value.userId, value.input);
      return;
    }
    case "user.reset": {
      const value = object({ userId: userIdSchema })
        .strict()
        .parse(action.payload);
      await resetUserAccess(context.db, actor, value.userId);
      return;
    }
    case "owner.otp.issue": {
      const value = object({
        phone: string().regex(/^[+()\d\s.-]{10,24}$/),
      })
        .strict()
        .parse(action.payload);
      const setup = await managementMutation(
        context.db,
        actor,
        action,
        async (tx) => {
          const started = await startOwnerSetupInTx(tx, value.phone);
          return {
            result: { code: started.code, expiresAt: started.expiresAt },
            subjectId: started.ownerId,
          };
        },
      );
      await botReply(
        context,
        `threads. owner setup\nCode: ${setup.code}\nExpires in 5 minutes. Open the app and enter this code with your mobile number to finish owner setup. This code was sent only to this private chat; never share it.`,
      );
      return;
    }
    case "device.revoke": {
      const value = object({
        userId: userIdSchema,
        deviceId: userIdSchema,
      })
        .strict()
        .parse(action.payload);
      await revokeManagedDevice(
        context.db,
        actor,
        value.userId,
        value.deviceId,
      );
      return;
    }
  }
}
