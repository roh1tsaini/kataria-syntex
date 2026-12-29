/**
 * Every change the bot makes: a single-use confirmation proposal with Confirm
 * and Cancel, then the same users service the app calls.
 */
import { object, strictObject, string } from "zod";
import { userInputSchema } from "@kataria-syntex/shared/users";
import type { TelegramActionInput } from "../db/telegram-admin";
import { deliver } from "../lib/delivery/index";
import { telegramGroupId, type TelegramInlineButton } from "../lib/telegram";
import type { Markup } from "../lib/telegram-html";
import { setupDeveloper } from "./developer-setup";
import { AuthFlowError } from "./errors";
import {
  BOT_HOME_ROW,
  botManager,
  botPerson,
  botPropose,
  type BotContext,
} from "./telegram-bot-common";
import { telegramCompactId } from "./telegram-input";
import { codeSentMessage, proposals, setupDoneNote } from "./telegram-messages";
import {
  createUser,
  createUserCode,
  listUserDevices,
  resetUser,
  revokeUserDevice,
  setUserBlocked,
  updateUser,
  userIdSchema,
  userPatchSchema,
} from "./users";

export type UserAction =
  "block" | "unblock" | "reset" | "code" | "admin" | "staff";

export async function botUserAction(
  context: BotContext,
  kind: UserAction,
  reference: string,
): Promise<void> {
  const change = kind === "reset" || kind === "code" ? "details" : "authority";
  const person = await botPerson(context, reference, change);
  const payload = { userId: person.id };
  const backRow = [
    [
      {
        text: "⬅️ Back",
        callback_data: `users:${telegramCompactId(person.id)}`,
      },
    ],
  ];
  switch (kind) {
    case "block":
      await botPropose(
        context,
        { kind: "user.block", payload },
        proposals.block(person),
        { extraRows: () => backRow },
      );
      return;
    case "unblock":
      await botPropose(
        context,
        { kind: "user.unblock", payload },
        proposals.unblock(person),
        { extraRows: () => backRow },
      );
      return;
    case "reset":
      await botPropose(
        context,
        { kind: "user.reset", payload },
        proposals.reset(person),
        { extraRows: () => backRow },
      );
      return;
    case "code":
      if (person.status === "disabled")
        throw new AuthFlowError("user_blocked", 409);
      // A developer still waiting for the first sign-in finishes setup first.
      if (person.status === "pending")
        throw new AuthFlowError("auth_not_ready", 503);
      await botPropose(
        context,
        { kind: "user.code", payload },
        proposals.code(person),
        { extraRows: () => backRow },
      );
      return;
    default:
      await botPropose(
        context,
        {
          kind: "user.update",
          payload: { ...payload, patch: { role: kind } },
        },
        kind === "admin"
          ? proposals.makeAdmin(person)
          : proposals.makeStaff(person),
        { extraRows: () => backRow },
      );
  }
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
    {
      extraRows: () => [
        [
          {
            text: "⬅️ Back",
            callback_data: `devices:${telegramCompactId(person.id)}`,
          },
        ],
      ],
    },
  );
}

type Outcome = {
  /** What was done, in a few words. */
  label: string;
  userId: string;
  note?: Markup;
  keyboard?: TelegramInlineButton[][];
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
  const { label, userId, note, keyboard } = await execute(
    context,
    nonce,
    action,
  );
  return {
    label,
    note,
    keyboard: keyboard ?? [
      [
        {
          text: "👤 Open person",
          callback_data: `users:${telegramCompactId(userId)}`,
        },
      ],
      BOT_HOME_ROW,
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
        label: "Your account is ready",
        userId: user.id,
        note: setupDoneNote(user.phone ?? phone, delivered),
        keyboard: [BOT_HOME_ROW],
      };
    }
    case "user.create": {
      const { input } = strictObject({ input: userInputSchema }).parse(
        action.payload,
      );
      const user = await createUser(db, manager, input);
      const id = telegramCompactId(user.id);
      return {
        label: `${user.name} added`,
        userId: user.id,
        keyboard: [
          [
            {
              text: "🔐 Choose what they can open",
              callback_data: `access:${id}`,
            },
          ],
          [{ text: "🔑 Give sign-in code", callback_data: `code:${id}` }],
          BOT_HOME_ROW,
        ],
      };
    }
    case "user.update": {
      const { userId, patch } = object({
        userId: userIdSchema,
        patch: userPatchSchema,
      })
        .strict()
        .parse(action.payload);
      await updateUser(db, manager, userId, patch);
      const onlyAccess =
        patch.access !== undefined &&
        patch.name === undefined &&
        patch.phone === undefined &&
        patch.email === undefined &&
        patch.role === undefined;
      return {
        label: onlyAccess ? "Access saved" : "Details saved",
        userId,
      };
    }
    case "user.block":
    case "user.unblock": {
      const { userId } = oneUser.parse(action.payload);
      const blocked = action.kind === "user.block";
      await setUserBlocked(db, manager, userId, blocked);
      return {
        label: blocked ? "Person blocked" : "Person unblocked",
        userId,
      };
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
