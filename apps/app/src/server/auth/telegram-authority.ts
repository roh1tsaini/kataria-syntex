import { eq } from "drizzle-orm";
import { telegramAdmins } from "../db/telegram-admin";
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
  groupId: string;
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

function configuredGroupId(value: unknown): string | null {
  if (typeof value !== "string" || !/^-[1-9]\d{0,15}$/.test(value)) return null;
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric < 0 ? String(numeric) : null;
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

/** Creates an authority-bearing actor only for a fresh message in the configured group. */
export function createTelegramActor(
  env: TelegramAuthorityEnvironment,
  secretHeader: unknown,
  metadata: TelegramActorMetadata,
  now = Date.now(),
): TelegramActor | null {
  const groupId = configuredGroupId(env.TELEGRAM_GROUP_ID);
  const actorId = positiveTelegramId(metadata.actorId);
  const updateId = metadata.updateId;
  if (
    !validTelegramWebhookSecret(env, secretHeader) ||
    !groupId ||
    !actorId ||
    typeof updateId !== "number" ||
    !Number.isSafeInteger(updateId) ||
    updateId < 0 ||
    (metadata.chatType !== "group" && metadata.chatType !== "supergroup") ||
    typeof metadata.chatId !== "number" ||
    !Number.isSafeInteger(metadata.chatId) ||
    String(metadata.chatId) !== groupId ||
    !isFreshMessageTimestamp(metadata.messageTimestamp, now)
  ) {
    return null;
  }

  const actor = Object.freeze({
    [telegramActorBrand]: true as const,
    actorId,
    groupId,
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

/** Returns the normalized numeric ID, rejecting the immutable primary owner as an ACL target. */
export function telegramAdminTargetId(
  env: TelegramAuthorityEnvironment,
  candidate: unknown,
): string {
  const targetId = positiveTelegramId(candidate);
  const ownerId = positiveTelegramId(env.TELEGRAM_ADMIN_ID);
  if (!targetId || !ownerId || targetId === ownerId)
    throw new AuthorizationError();
  return targetId;
}

export type TelegramAdminAuthority = Readonly<{
  actorId: string;
  groupId: string;
  primaryOwner: boolean;
}>;

type TelegramAuthorityDb = Db | Transaction;

/** Checks the independent bot-admin ACL; locked checks belong in mutation transactions. */
export async function authorizeTelegramAdmin(
  db: TelegramAuthorityDb,
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
  options: { lock?: boolean } = {},
): Promise<TelegramAdminAuthority> {
  assertVerifiedTelegramActor(actor);
  const configuredOwner = positiveTelegramId(env.TELEGRAM_ADMIN_ID);
  const currentGroup = configuredGroupId(env.TELEGRAM_GROUP_ID);
  if (!configuredOwner || !currentGroup || actor.groupId !== currentGroup)
    throw new AuthorizationError();

  if (actor.actorId === configuredOwner) {
    return {
      actorId: actor.actorId,
      groupId: actor.groupId,
      primaryOwner: true,
    };
  }

  const query = db
    .select({
      telegramId: telegramAdmins.telegramId,
      enabled: telegramAdmins.enabled,
    })
    .from(telegramAdmins)
    .where(eq(telegramAdmins.telegramId, actor.actorId))
    .limit(1);
  const rows = options.lock ? await query.for("update") : await query;
  const row = rows[0];
  if (!row || row.enabled !== 1 || row.telegramId !== actor.actorId)
    throw new AuthorizationError();

  return {
    actorId: actor.actorId,
    groupId: actor.groupId,
    primaryOwner: false,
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
