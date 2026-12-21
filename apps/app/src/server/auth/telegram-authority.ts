import type { Env } from "../env";
import type { Db, Transaction } from "../lib/db";
import { timingSafeEqual } from "../lib/token";
import { AuthorizationError } from "./errors";

const TELEGRAM_MESSAGE_MAX_AGE_MS = 5 * 60_000;
const TELEGRAM_SECRET_MAX_LENGTH = 256;
const TELEGRAM_SECRET_MIN_LENGTH = 32;
const telegramActorBrand: unique symbol = Symbol("TelegramActor");
const verifiedActors = new WeakSet<object>();

export type TelegramActor = Readonly<{
  readonly [telegramActorBrand]: true;
  actorId: string;
  /** Private chat id. Command authority exists only in private chats, where it always equals actorId. */
  chatId: string;
  updateId: string;
  messageTimestamp: number;
}>;

export type TelegramActorMetadata = Readonly<{
  updateId: unknown;
  actorId: unknown;
  chatId: unknown;
  chatType: unknown;
  /** For callbacks, this is the original message's date, not callback_query's date. */
  messageTimestamp: unknown;
}>;

export type TelegramAuthorityEnvironment = Pick<
  Env,
  "TELEGRAM_ADMIN_ID" | "TELEGRAM_WEBHOOK_SECRET"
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

function isFreshMessageTimestamp(
  timestamp: unknown,
  now: number,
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

/**
 * Creates an authority-bearing actor only for a fresh non-bot update in the
 * sender's own private chat. Group chats are sign-in code and alert delivery
 * only: group membership grants zero command authority, so no actor is ever
 * created from a group update.
 */
export function createTelegramActor(
  env: TelegramAuthorityEnvironment,
  secretHeader: unknown,
  metadata: TelegramActorMetadata,
  now = Date.now(),
): TelegramActor | null {
  const actorId = positiveTelegramId(metadata.actorId);
  const updateId = metadata.updateId;
  if (
    !validTelegramWebhookSecret(env, secretHeader) ||
    !actorId ||
    typeof updateId !== "number" ||
    !Number.isSafeInteger(updateId) ||
    updateId < 0 ||
    metadata.chatType !== "private" ||
    typeof metadata.chatId !== "number" ||
    !Number.isSafeInteger(metadata.chatId) ||
    metadata.chatId <= 0 ||
    String(metadata.chatId) !== actorId ||
    !isFreshMessageTimestamp(metadata.messageTimestamp, now)
  ) {
    return null;
  }

  const actor = Object.freeze({
    [telegramActorBrand]: true as const,
    actorId,
    chatId: actorId,
    updateId: String(updateId),
    messageTimestamp: metadata.messageTimestamp,
  });
  verifiedActors.add(actor);
  return actor;
}

/** Internal consumers reject structurally forged actors and actors that aged out. */
export function assertVerifiedTelegramActor(
  actor: TelegramActor,
  now = Date.now(),
): void {
  if (
    !verifiedActors.has(actor) ||
    !isFreshMessageTimestamp(actor.messageTimestamp, now)
  ) {
    throw new AuthorizationError();
  }
}

type TelegramAdminAuthority = Readonly<{
  actorId: string;
  chatId: string;
  primaryOwner: boolean;
}>;

type TelegramAuthorityDb = Db | Transaction;

/**
 * Bot authority is the single configured private chat owner: only
 * TELEGRAM_ADMIN_ID, in that person's own private chat, may run commands.
 * The database parameter stays in the signature for locked mutation
 * transactions, which pass their transaction handle; no ACL lookup is needed.
 */
export async function authorizeTelegramAdmin(
  db: TelegramAuthorityDb,
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
  options: { lock?: boolean } = {},
): Promise<TelegramAdminAuthority> {
  void db;
  void options;
  assertVerifiedTelegramActor(actor);
  const configuredOwner = positiveTelegramId(env.TELEGRAM_ADMIN_ID);
  if (!configuredOwner || actor.actorId !== configuredOwner)
    throw new AuthorizationError();
  return {
    actorId: actor.actorId,
    chatId: actor.chatId,
    primaryOwner: true,
  };
}

export function isTelegramPrimaryOwner(
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
): boolean {
  assertVerifiedTelegramActor(actor);
  const ownerId = positiveTelegramId(env.TELEGRAM_ADMIN_ID);
  return ownerId !== null && actor.actorId === ownerId;
}
