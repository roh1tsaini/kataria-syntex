/** Test-only people, sessions and Telegram actors on the SQLite-backed database. */
import { NO_ACCESS, type UserRole } from "@kataria-syntex/shared/access";
import type { UserInput } from "@kataria-syntex/shared/users";
import {
  createTelegramPendingAction,
  type TelegramActionInput,
} from "../db/telegram-admin";
import type { Env } from "../env";
import { testTidb, type TestTidb } from "../lib/test-tidb";
import type { Manager } from "./management";
import type { Actor } from "./session";
import { createTelegramActor } from "./telegram-authority";

export const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_GROUP_ID: "-100999",
  TELEGRAM_BOT_TOKEN: "test-token",
  TELEGRAM_WEBHOOK_SECRET: "test-webhook-secret".padEnd(32, "x"),
  TOTP_ENCRYPTION_KEY: "A".repeat(43),
} as Env & {
  TELEGRAM_GROUP_ID: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  TOTP_ENCRYPTION_KEY: string;
};

export const GROUP_MEMBER_ID = 777;

export type Person = "developer" | "admin" | "admin2" | "staff" | "staff2";

const uuid = (tail: string) =>
  `00000000-0000-4000-8000-${tail.padStart(12, "0")}`;

export const PEOPLE: Record<
  Person,
  { id: string; name: string; role: UserRole; phone: string }
> = {
  developer: {
    id: uuid("d1"),
    name: "Rohit",
    role: "developer",
    phone: "+919000000001",
  },
  admin: {
    id: uuid("a1"),
    name: "Asha",
    role: "admin",
    phone: "+919000000002",
  },
  admin2: {
    id: uuid("a2"),
    name: "Anil",
    role: "admin",
    phone: "+919000000003",
  },
  staff: {
    id: uuid("51"),
    name: "Ravi",
    role: "staff",
    phone: "+919000000004",
  },
  staff2: {
    id: uuid("52"),
    name: "Sita",
    role: "staff",
    phone: "+919000000005",
  },
};

export const deviceOf = (person: Person) =>
  uuid(`de${PEOPLE[person].id.slice(-2)}`);
export const sessionOf = (person: Person) =>
  uuid(`5e${PEOPLE[person].id.slice(-2)}`);

const at = "2026-01-01T00:00:00.000Z";

/** Each person is active with one signed-in device. */
export function world(...people: Person[]): TestTidb {
  const t = testTidb();
  for (const person of people.length
    ? people
    : (Object.keys(PEOPLE) as Person[])) {
    const { id, name, role, phone } = PEOPLE[person];
    t.insert("users", {
      id,
      name,
      role,
      phone,
      access: JSON.stringify(NO_ACCESS),
      status: "active",
      auth_version: 1,
      created_at: at,
      updated_at: at,
    });
    t.insert("devices", {
      id: deviceOf(person),
      user_id: id,
      installation_id: `installation-${person}-0001`,
      label: `${name}'s phone`,
      platform: "android",
      created_at: at,
      last_seen_at: at,
    });
    t.insert("sessions", {
      id: sessionOf(person),
      device_id: deviceOf(person),
      token_hash: new Bun.CryptoHasher("sha256")
        .update(tokenOf(person))
        .digest("hex"),
      created_at: at,
    });
  }
  return t;
}

export const tokenOf = (person: Person) => person.padEnd(43, "T");

export function actorOf(person: Person): Actor {
  const { id, name, role } = PEOPLE[person];
  return {
    userId: id,
    deviceId: deviceOf(person),
    sessionId: sessionOf(person),
    authVersion: 1,
    name,
    role,
    access: NO_ACCESS,
  };
}

export const appManager = (person: Person): Manager => ({
  source: "app",
  auth: actorOf(person),
});

let updates = 1000;

export function telegramActor(
  trust: "developer" | "group",
  firstName = trust === "developer" ? "Rohit" : "Meena",
) {
  const developer = trust === "developer";
  const actor = createTelegramActor(env, env.TELEGRAM_WEBHOOK_SECRET, {
    updateId: ++updates,
    actorId: developer ? 12345 : GROUP_MEMBER_ID,
    firstName,
    chatId: developer ? 12345 : Number(env.TELEGRAM_GROUP_ID),
    chatType: developer ? "private" : "supergroup",
    source: "message",
    messageTimestamp: Math.floor(Date.now() / 1000),
  });
  if (!actor) throw new Error("actor_factory_failed");
  return actor;
}

/** A confirmed Telegram action, as the bot hands it to the users service. */
export async function telegramManager(
  t: TestTidb,
  trust: "developer" | "group",
  action: TelegramActionInput = { kind: "user.update", payload: {} },
): Promise<Manager & { source: "telegram" }> {
  const actor = telegramActor(trust);
  const pending = await t.db.transaction((tx) =>
    createTelegramPendingAction(tx, env, actor, action),
  );
  if (!pending) throw new Error("proposal_failed");
  return {
    source: "telegram",
    env,
    telegram: actor,
    confirmation: { ...action, nonce: pending.nonce },
  };
}

/** Staff access as the app sends it: everything closed except `changes`. */
export const access = (
  changes: Partial<UserInput["access"]> = {},
): UserInput["access"] => ({
  ...(NO_ACCESS as UserInput["access"]),
  ...changes,
});
