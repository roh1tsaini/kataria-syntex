/**
 * Who may run bot actions: the developer in their own private chat, or any
 * real person posting in the trusted group. Nothing else, including a group
 * member's private chat with the bot.
 */
import type { Env } from "../env";
import { telegramGroupId } from "../lib/telegram";
import { timingSafeEqual } from "../lib/token";
import { AuthorizationError } from "./errors";

const TELEGRAM_MESSAGE_MAX_AGE_MS = 5 * 60_000;
const TELEGRAM_SECRET_MAX_LENGTH = 256;
const TELEGRAM_SECRET_MIN_LENGTH = 32;
const NAME_MAX_LENGTH = 64;
const telegramActorBrand: unique symbol = Symbol("TelegramActor");
const verifiedActors = new WeakSet<object>();

/** The chat an update came from decides what it may reach. */
export type TelegramTrust = "developer" | "group";

/** Button taps are fresh on arrival; typed messages must be at most 5 minutes old. */
export type TelegramUpdateSource = "message" | "callback";

export type TelegramActor = Readonly<{
  readonly [telegramActorBrand]: true;
  actorId: string;
  /** Where every reply goes: the private chat or the group. */
  chatId: string;
  firstName: string;
  trust: TelegramTrust;
  source: TelegramUpdateSource;
  updateId: string;
  /** For messages: Telegram's message.date (seconds). For callbacks: message date if present. */
  messageTimestamp: number;
  /** Server arrival time (ms). Keeps button taps fresh while bounding cached actor reuse. */
  arrivedAt: number;
}>;

export type TelegramActorMetadata = Readonly<{
  updateId: unknown;
  actorId: unknown;
  firstName?: unknown;
  chatId: unknown;
  chatType: unknown;
  source: TelegramUpdateSource;
  /** For messages, this is message.date (seconds). For callbacks, the original message's date. */
  messageTimestamp: unknown;
}>;

export type TelegramAuthorityEnvironment = Pick<
  Env,
  "TELEGRAM_ADMIN_ID" | "TELEGRAM_GROUP_ID" | "TELEGRAM_WEBHOOK_SECRET"
>;

export function validTelegramWebhookSecret(
  env: Pick<Env, "TELEGRAM_WEBHOOK_SECRET">,
  supplied: unknown,
): boolean {
  const secret = env.TELEGRAM_WEBHOOK_SECRET;
  return (
    typeof secret === "string" &&
    secret.length >= TELEGRAM_SECRET_MIN_LENGTH &&
    secret.length <= TELEGRAM_SECRET_MAX_LENGTH &&
    /^[A-Za-z0-9_-]+$/.test(secret) &&
    typeof supplied === "string" &&
    supplied.length <= TELEGRAM_SECRET_MAX_LENGTH &&
    timingSafeEqual(supplied, secret)
  );
}

function positiveTelegramId(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value !== "string" || !/^\d{1,16}$/.test(value)) return null;
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric > 0 ? String(numeric) : null;
}

export function isFreshTelegramMessage(
  timestamp: unknown,
  now = Date.now(),
): timestamp is number {
  if (
    typeof timestamp !== "number" ||
    !Number.isSafeInteger(timestamp) ||
    timestamp < 0 ||
    !Number.isSafeInteger(now) ||
    now < 0
  ) {
    return false;
  }
  const messageTime = timestamp * 1000;
  return (
    Number.isSafeInteger(messageTime) &&
    messageTime <= now &&
    now - messageTime <= TELEGRAM_MESSAGE_MAX_AGE_MS
  );
}

/** The trust a chat carries for this sender, or null for any other chat. */
export function telegramChatTrust(
  env: Pick<Env, "TELEGRAM_ADMIN_ID" | "TELEGRAM_GROUP_ID">,
  chatType: unknown,
  chatId: unknown,
  actorId: unknown,
): TelegramTrust | null {
  if (typeof chatId !== "number" || !Number.isSafeInteger(chatId)) return null;
  if (chatType === "private") {
    const developer = positiveTelegramId(env.TELEGRAM_ADMIN_ID);
    return developer &&
      String(chatId) === developer &&
      positiveTelegramId(actorId) === developer
      ? "developer"
      : null;
  }
  return (chatType === "group" || chatType === "supergroup") &&
    String(chatId) === telegramGroupId(env)
    ? "group"
    : null;
}

/**
 * An authority-bearing actor for a trusted chat.
 * Typed messages must be at most 5 minutes old; button taps are treated as
 * fresh when they arrive (pending confirmations carry their own 5-minute expiry).
 */
export function createTelegramActor(
  env: TelegramAuthorityEnvironment,
  secretHeader: unknown,
  metadata: TelegramActorMetadata,
  now = Date.now(),
): TelegramActor | null {
  const actorId = positiveTelegramId(metadata.actorId);
  const updateId = metadata.updateId;
  const trust = telegramChatTrust(
    env,
    metadata.chatType,
    metadata.chatId,
    metadata.actorId,
  );
  if (
    !validTelegramWebhookSecret(env, secretHeader) ||
    !actorId ||
    !trust ||
    typeof updateId !== "number" ||
    !Number.isSafeInteger(updateId) ||
    updateId < 0 ||
    !Number.isSafeInteger(now) ||
    now < 0 ||
    typeof metadata.messageTimestamp !== "number" ||
    !Number.isSafeInteger(metadata.messageTimestamp) ||
    metadata.messageTimestamp < 0
  ) {
    return null;
  }
  if (
    metadata.source === "message" &&
    !isFreshTelegramMessage(metadata.messageTimestamp, now)
  ) {
    return null;
  }
  const firstName =
    typeof metadata.firstName === "string"
      ? metadata.firstName
          .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
          .trim()
          .slice(0, NAME_MAX_LENGTH)
      : "";

  const actor = Object.freeze({
    [telegramActorBrand]: true as const,
    actorId,
    chatId: String(metadata.chatId),
    firstName: firstName || actorId,
    trust,
    source: metadata.source,
    updateId: String(updateId),
    messageTimestamp: metadata.messageTimestamp,
    arrivedAt: now,
  });
  verifiedActors.add(actor);
  return actor;
}

/** Internal consumers reject structurally forged actors and actors that aged out. */
export function assertVerifiedTelegramActor(
  actor: TelegramActor,
  now = Date.now(),
): void {
  if (!verifiedActors.has(actor)) throw new AuthorizationError();
  if (actor.source === "message") {
    if (!isFreshTelegramMessage(actor.messageTimestamp, now))
      throw new AuthorizationError();
    return;
  }
  if (
    !Number.isSafeInteger(actor.arrivedAt) ||
    actor.arrivedAt > now ||
    now - actor.arrivedAt > TELEGRAM_MESSAGE_MAX_AGE_MS
  ) {
    throw new AuthorizationError();
  }
}

/**
 * Rechecked against the current configuration wherever authority is used,
 * including when a confirmation is consumed.
 */
export function telegramTrust(
  env: Pick<Env, "TELEGRAM_ADMIN_ID" | "TELEGRAM_GROUP_ID">,
  actor: TelegramActor,
): TelegramTrust {
  assertVerifiedTelegramActor(actor);
  const current =
    actor.trust === "developer"
      ? actor.chatId === positiveTelegramId(env.TELEGRAM_ADMIN_ID) &&
        actor.actorId === actor.chatId
      : actor.chatId === telegramGroupId(env);
  if (!current) throw new AuthorizationError();
  return actor.trust;
}
