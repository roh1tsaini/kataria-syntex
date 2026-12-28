/**
 * Every change the bot makes: a proposal with Confirm and Cancel, then the
 * same users service the app calls.
 */
import { object, strictObject, string } from "zod";
import {
  ACCESS_AREAS,
  AREA_LEVELS,
  NO_ACCESS,
} from "@kataria-syntex/shared/access";
import { userInputSchema, type UserInput } from "@kataria-syntex/shared/users";
import type { TelegramActionInput } from "../db/telegram-admin";
import { deliver } from "../lib/delivery/index";
import { telegramGroupId, type TelegramInlineButton } from "../lib/telegram";
import type { Markup } from "../lib/telegram-html";
import { normalizePhone } from "../lib/phone";
import { setupDeveloper } from "./developer-setup";
import { AuthFlowError } from "./errors";
import {
  BOT_BACK,
  botManager,
  botPerson,
  botPropose,
  botReply,
  botTrust,
  type BotContext,
} from "./telegram-bot-common";
import { botStaff } from "./telegram-bot-views";
import {
  telegramCompactId,
  telegramFields,
  type TelegramCommandName,
} from "./telegram-input";
import {
  codeSentMessage,
  commandGuide,
  proposals,
  replies,
} from "./telegram-messages";
import {
  createUser,
  createUserCode,
  listUserDevices,
  listUsers,
  normalizeUserPatch,
  parseUserInput,
  resetUser,
  revokeUserDevice,
  setUserBlocked,
  updateUser,
  userIdSchema,
  userPatchSchema,
} from "./users";

export type UserAction =
  "block" | "unblock" | "reset" | "code" | "admin" | "staff";

/** `-` or nothing means blank. */
const contact = (value: string | undefined) =>
  value && value !== "-" ? value : null;

export async function botUserAction(
  context: BotContext,
  kind: UserAction,
  reference: string,
): Promise<void> {
  const change = kind === "reset" || kind === "code" ? "details" : "authority";
  const person = await botPerson(context, reference, change);
  const payload = { userId: person.id };
  switch (kind) {
    case "block":
      return botPropose(
        context,
        { kind: "user.block", payload },
        proposals.block(person),
      );
    case "unblock":
      return botPropose(
        context,
        { kind: "user.unblock", payload },
        proposals.unblock(person),
      );
    case "reset":
      return botPropose(
        context,
        { kind: "user.reset", payload },
        proposals.reset(person),
      );
    case "code":
      if (person.status === "disabled")
        throw new AuthFlowError("user_blocked", 409);
      // A developer still waiting for the first sign-in uses /setup.
      if (person.status === "pending")
        throw new AuthFlowError("auth_not_ready", 503);
      return botPropose(
        context,
        { kind: "user.code", payload },
        proposals.code(person),
      );
    default:
      return botPropose(
        context,
        {
          kind: "user.update",
          payload: { ...payload, patch: { role: kind } },
        },
        kind === "admin"
          ? proposals.makeAdmin(person)
          : proposals.makeStaff(person),
      );
  }
}

export async function botSetLevel(
  context: BotContext,
  reference: string,
  areaIndex: number,
  levelIndex: number,
): Promise<void> {
  const person = await botStaff(context, reference);
  const area = ACCESS_AREAS[areaIndex];
  const level = area && AREA_LEVELS[area][levelIndex];
  if (!area || !level) throw new AuthFlowError("invalid_request");
  await botPropose(
    context,
    {
      kind: "user.update",
      payload: { userId: person.id, patch: { access: { [area]: level } } },
    },
    proposals.level(person, area, level),
  );
}

export async function botSetDeleting(
  context: BotContext,
  reference: string,
  on: boolean,
): Promise<void> {
  const person = await botStaff(context, reference);
  await botPropose(
    context,
    {
      kind: "user.update",
      payload: { userId: person.id, patch: { access: { delete: on } } },
    },
    proposals.deleting(person, on),
  );
}

export async function botRemoveDevice(
  context: BotContext,
  reference: string,
  deviceId: string,
): Promise<void> {
  const person = await botPerson(context, reference, "details");
  const device = (await listUserDevices(context.db, person.id)).find(
    (item) => item.id === deviceId,
  );
  if (!device) throw new AuthFlowError("not_found", 404);
  await botPropose(
    context,
    { kind: "device.revoke", payload: { userId: person.id, deviceId } },
    proposals.revoke(person, device.label),
  );
}

/** True when the command is one that changes something. */
export async function botPrepareCommand(
  context: BotContext,
  name: TelegramCommandName,
  argument: string,
): Promise<boolean> {
  const takes: Partial<Record<TelegramCommandName, [number, number]>> = {
    setup: [1, 1],
    add_user: [2, 3],
    edit_user: [3, 4],
    block_user: [1, 1],
    unblock_user: [1, 1],
    reset_user: [1, 1],
    code: [1, 1],
    revoke_device: [2, 2],
  };
  const range = takes[name];
  if (!range) return false;
  if (name === "setup" && botTrust(context) !== "developer") {
    await botReply(context, replies.setupPrivate);
    return true;
  }
  const fields = telegramFields(argument);
  const first = fields[0] ?? "";
  if (!first) {
    await botReply(context, commandGuide(name));
    return true;
  }
  if (fields.length < range[0] || fields.length > range[1])
    throw new AuthFlowError("invalid_request");
  switch (name) {
    case "setup": {
      const phone = normalizePhone(first);
      if (!phone) throw new AuthFlowError("invalid_identifier");
      await botPropose(
        context,
        { kind: "developer.setup", payload: { phone } },
        proposals.setup(phone),
      );
      break;
    }
    case "add_user": {
      const input: UserInput = parseUserInput({
        name: first,
        phone: contact(fields[1]),
        email: contact(fields[2]),
        role: "staff",
        access: NO_ACCESS,
      });
      if (!(await listUsers(context.db, ["developer"])).length) {
        await botReply(context, replies.setupFirst);
        break;
      }
      await botPropose(
        context,
        { kind: "user.create", payload: { input } },
        proposals.add(input),
      );
      break;
    }
    case "edit_user": {
      const person = await botPerson(context, first, "details");
      const patch = normalizeUserPatch(
        userPatchSchema.parse({
          name: fields[1],
          phone: contact(fields[2]),
          ...(fields[3] === undefined ? {} : { email: contact(fields[3]) }),
        }),
      );
      const after = { ...person, ...patch } as typeof person;
      if (!after.phone && !after.email)
        throw new AuthFlowError("invalid_request");
      await botPropose(
        context,
        { kind: "user.update", payload: { userId: person.id, patch } },
        proposals.edit(person, after),
      );
      break;
    }
    case "block_user":
      await botUserAction(context, "block", first);
      break;
    case "unblock_user":
      await botUserAction(context, "unblock", first);
      break;
    case "reset_user":
      await botUserAction(context, "reset", first);
      break;
    case "code":
      await botUserAction(context, "code", first);
      break;
    case "revoke_device": {
      const device = userIdSchema.safeParse(fields[1]);
      if (!device.success) throw new AuthFlowError("invalid_request");
      await botRemoveDevice(context, first, device.data);
      break;
    }
  }
  return true;
}

type Outcome = {
  /** What was done, in a few words. */
  label: string;
  userId: string;
  note?: Markup;
};

const oneUser = object({ userId: userIdSchema }).strict();

/** Only schema-validated stored actions reach the users service. */
export async function botExecuteAction(
  context: BotContext,
  nonce: string,
  action: TelegramActionInput,
): Promise<{
  label: string;
  note?: Markup;
  keyboard: TelegramInlineButton[][];
}> {
  const { label, userId, note } = await execute(context, nonce, action);
  return {
    label,
    note,
    keyboard: [
      [
        {
          text: "Open person",
          callback_data: `users:${telegramCompactId(userId)}`,
        },
      ],
      BOT_BACK,
    ],
  };
}

async function execute(
  context: BotContext,
  nonce: string,
  action: TelegramActionInput,
): Promise<Outcome> {
  const { db, env } = context;
  const manager = botManager(context, { ...action, nonce });
  switch (action.kind) {
    case "developer.setup": {
      const { phone } = strictObject({ phone: string().max(24) }).parse(
        action.payload,
      );
      const { user, issued } = await setupDeveloper(
        db,
        manager,
        phone,
        env.TOTP_ENCRYPTION_KEY,
      );
      const delivered = await deliver(env, {
        kind: "setup-code",
        person: user,
        code: issued.code,
        expiresAt: issued.expiresAt,
      });
      return {
        label: "Developer account ready for its first sign-in",
        userId: user.id,
        note: codeSentMessage(delivered, "developer"),
      };
    }
    case "user.create": {
      const { input } = strictObject({ input: userInputSchema }).parse(
        action.payload,
      );
      const user = await createUser(db, manager, input);
      return { label: "Person added", userId: user.id };
    }
    case "user.update": {
      const { userId, patch } = object({
        userId: userIdSchema,
        patch: userPatchSchema,
      })
        .strict()
        .parse(action.payload);
      await updateUser(db, manager, userId, patch);
      return { label: "Person updated", userId };
    }
    case "user.block":
    case "user.unblock": {
      const { userId } = oneUser.parse(action.payload);
      const blocked = action.kind === "user.block";
      await setUserBlocked(db, manager, userId, blocked);
      return { label: blocked ? "Person blocked" : "Person unblocked", userId };
    }
    case "user.reset": {
      const { userId } = oneUser.parse(action.payload);
      await resetUser(db, manager, userId);
      return { label: "Signed out everywhere", userId };
    }
    case "user.code": {
      const { userId } = oneUser.parse(action.payload);
      const { user, issued } = await createUserCode(
        db,
        manager,
        userId,
        env.TOTP_ENCRYPTION_KEY,
      );
      const delivered = await deliver(env, {
        kind: "created-code",
        person: user,
        code: issued.code,
        expiresAt: issued.expiresAt,
        createdBy: `${context.actor.firstName} (Telegram)`,
      });
      return {
        label: "Sign-in code created",
        userId,
        note: codeSentMessage(
          delivered,
          user.role !== "developer" && telegramGroupId(env)
            ? "group"
            : "developer",
        ),
      };
    }
    case "device.revoke": {
      const { userId, deviceId } = object({
        userId: userIdSchema,
        deviceId: userIdSchema,
      })
        .strict()
        .parse(action.payload);
      await revokeUserDevice(db, manager, userId, deviceId);
      return { label: "Device removed", userId };
    }
  }
}
