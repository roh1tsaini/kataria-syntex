import { and, eq, gt } from "drizzle-orm";
import {
  index,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import {
  assertVerifiedTelegramActor,
  authorizeTelegramAdmin,
  type TelegramActor,
  type TelegramAuthorityEnvironment,
} from "../auth/telegram-authority";
import type { Db, Transaction } from "../lib/db";
import { changedRows, isDuplicateKey } from "../lib/db";
import { AuthorizationError } from "../auth/errors";

export const telegramPendingActions = mysqlTable(
  "telegram_pending_actions",
  {
    nonce: varchar("nonce", { length: 36 }).primaryKey(),
    // Telegram update IDs are globally unique for this bot and prevent replayed proposals.
    sourceUpdateId: varchar("source_update_id", { length: 20 }).notNull(),
    actorId: varchar("actor_id", { length: 16 }).notNull(),
    // Commands run in private chats, so the chat id always equals the actor id.
    chatId: varchar("chat_id", { length: 17 }).notNull(),
    actionKind: varchar("action_kind", { length: 32 }).notNull(),
    payloadJson: text("payload_json").notNull(),
    status: varchar("status", { length: 10 }).notNull(),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    expiresAt: varchar("expires_at", { length: 24 }).notNull(),
    consumedAt: varchar("consumed_at", { length: 24 }),
    cancelledAt: varchar("cancelled_at", { length: 24 }),
  },
  (table) => [
    uniqueIndex("idx_telegram_pending_source_update").on(table.sourceUpdateId),
    index("idx_telegram_pending_expiry").on(table.expiresAt, table.nonce),
  ],
);

export const TELEGRAM_ACTION_KINDS = [
  "user.create",
  "user.update",
  "user.reset",
  "owner.otp.issue",
  "device.revoke",
] as const;

export type TelegramActionKind = (typeof TELEGRAM_ACTION_KINDS)[number];

export function isTelegramActionKind(
  value: unknown,
): value is TelegramActionKind {
  return (
    typeof value === "string" &&
    (TELEGRAM_ACTION_KINDS as readonly string[]).includes(value)
  );
}

type TelegramSafeJson =
  | null
  | boolean
  | number
  | string
  | readonly TelegramSafeJson[]
  | { readonly [key: string]: TelegramSafeJson };

export type TelegramActionInput = Readonly<{
  kind: TelegramActionKind;
  payload: TelegramSafeJson;
}>;

export type TelegramPendingActionExpectation = TelegramActionInput &
  Readonly<{ nonce: string }>;

type TelegramPendingAction = Readonly<{
  nonce: string;
  kind: TelegramActionKind;
  payload: TelegramSafeJson;
  expiresAt: string;
}>;

const CONFIRMATION_LIFETIME_MS = 5 * 60_000;
const MAX_PAYLOAD_BYTES = 8_192;
const INVALID_ACTION = "invalid_telegram_action";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type JsonState = { nodes: number; seen: WeakSet<object> };

function safeJsonValue(
  value: unknown,
  state: JsonState,
  depth: number,
): TelegramSafeJson {
  state.nodes += 1;
  if (state.nodes > 2_048 || depth > 32) throw new Error(INVALID_ACTION);
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(INVALID_ACTION);
    return value;
  }
  if (typeof value !== "object") throw new Error(INVALID_ACTION);
  if (state.seen.has(value)) throw new Error(INVALID_ACTION);
  state.seen.add(value);

  if (Array.isArray(value)) {
    const items = value.map((item) => safeJsonValue(item, state, depth + 1));
    state.seen.delete(value);
    return items;
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null)
    throw new Error(INVALID_ACTION);
  const normalized = Object.create(null) as Record<string, TelegramSafeJson>;
  for (const key of Object.keys(value).sort()) {
    // Domain schemas reject credential fields; legitimate Telegram IDs can
    // have the same digit count as an OTP, so values are not classified by length.
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (
      /otp|code|secret|password|token|credential|authenticator|recovery|claimsecret/.test(
        normalizedKey,
      )
    ) {
      throw new Error(INVALID_ACTION);
    }
    normalized[key] = safeJsonValue(
      (value as Record<string, unknown>)[key],
      state,
      depth + 1,
    );
  }
  state.seen.delete(value);
  return normalized;
}

function prepareAction(input: TelegramActionInput): {
  kind: TelegramActionKind;
  payload: TelegramSafeJson;
  payloadJson: string;
} {
  if (!input || !isTelegramActionKind(input.kind))
    throw new Error(INVALID_ACTION);
  const payload = safeJsonValue(
    input.payload,
    { nodes: 0, seen: new WeakSet() },
    0,
  );
  const payloadJson = JSON.stringify(payload);
  if (new TextEncoder().encode(payloadJson).byteLength > MAX_PAYLOAD_BYTES)
    throw new Error(INVALID_ACTION);
  return { kind: input.kind, payload, payloadJson };
}

function parseStoredPayload(value: string): TelegramSafeJson {
  if (new TextEncoder().encode(value).byteLength > MAX_PAYLOAD_BYTES)
    throw new AuthorizationError();
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new AuthorizationError();
  }
  try {
    const normalized = safeJsonValue(
      parsed,
      { nodes: 0, seen: new WeakSet() },
      0,
    );
    if (JSON.stringify(normalized) !== value) throw new AuthorizationError();
    return normalized;
  } catch {
    throw new AuthorizationError();
  }
}

function assertExpectation(expected: TelegramPendingActionExpectation) {
  if (
    !expected ||
    typeof expected.nonce !== "string" ||
    !UUID_PATTERN.test(expected.nonce)
  )
    throw new AuthorizationError();
  try {
    return prepareAction(expected);
  } catch {
    throw new AuthorizationError();
  }
}

function isoTime(now: number): string {
  if (!Number.isFinite(now) || now < 0) throw new AuthorizationError();
  return new Date(now).toISOString();
}

type TelegramAdminDatabase = Db | Transaction;

async function findExpectedPendingAction(
  db: TelegramAdminDatabase,
  actor: TelegramActor,
  expected: TelegramPendingActionExpectation,
  now: number,
): Promise<TelegramPendingAction> {
  assertVerifiedTelegramActor(actor, now);
  const prepared = assertExpectation(expected);
  const row = (
    await db
      .select()
      .from(telegramPendingActions)
      .where(eq(telegramPendingActions.nonce, expected.nonce))
      .limit(1)
  )[0];
  const expiresAt = row ? Date.parse(row.expiresAt) : Number.NaN;
  if (
    !row ||
    row.status !== "pending" ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= now ||
    row.actorId !== actor.actorId ||
    row.chatId !== actor.chatId ||
    row.actionKind !== prepared.kind ||
    row.payloadJson !== prepared.payloadJson
  ) {
    throw new AuthorizationError();
  }
  const payload = parseStoredPayload(row.payloadJson);
  return {
    nonce: row.nonce,
    kind: prepared.kind,
    payload,
    expiresAt: row.expiresAt,
  };
}

/** Creates a single-use confirmation proposal for the configured Telegram admin. */
export async function createTelegramPendingAction(
  db: Transaction,
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
  action: TelegramActionInput,
): Promise<TelegramPendingAction | null> {
  assertVerifiedTelegramActor(actor);
  await authorizeTelegramAdmin(db, env, actor, { lock: true });
  const prepared = prepareAction(action);
  const now = Date.now();
  const createdAt = isoTime(now);
  const expiresAt = isoTime(now + CONFIRMATION_LIFETIME_MS);
  const nonce = crypto.randomUUID();
  try {
    await db.insert(telegramPendingActions).values({
      nonce,
      sourceUpdateId: actor.updateId,
      actorId: actor.actorId,
      chatId: actor.chatId,
      actionKind: prepared.kind,
      payloadJson: prepared.payloadJson,
      status: "pending",
      createdAt,
      expiresAt,
      consumedAt: null,
      cancelledAt: null,
    });
  } catch (error) {
    if (isDuplicateKey(error)) return null;
    throw error;
  }
  return { nonce, kind: prepared.kind, payload: prepared.payload, expiresAt };
}

/** Reads only the exact pending proposal for its original authorized actor and chat. */
export async function readTelegramPendingAction(
  db: TelegramAdminDatabase,
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
  expected: TelegramPendingActionExpectation,
): Promise<TelegramPendingAction> {
  await authorizeTelegramAdmin(db, env, actor);
  return findExpectedPendingAction(db, actor, expected, Date.now());
}

/** Consumes the exact proposal with a single-use CAS inside the caller's transaction. */
export async function consumeTelegramPendingAction(
  tx: Transaction,
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
  expected: TelegramPendingActionExpectation,
): Promise<TelegramPendingAction> {
  const now = Date.now();
  await authorizeTelegramAdmin(tx, env, actor, { lock: true });
  const pending = await findExpectedPendingAction(tx, actor, expected, now);
  const prepared = assertExpectation(expected);
  const at = isoTime(now);
  const consumed = await tx
    .update(telegramPendingActions)
    .set({ status: "consumed", consumedAt: at })
    .where(
      and(
        eq(telegramPendingActions.nonce, expected.nonce),
        eq(telegramPendingActions.actorId, actor.actorId),
        eq(telegramPendingActions.chatId, actor.chatId),
        eq(telegramPendingActions.actionKind, prepared.kind),
        eq(telegramPendingActions.payloadJson, prepared.payloadJson),
        eq(telegramPendingActions.status, "pending"),
        gt(telegramPendingActions.expiresAt, at),
      ),
    );
  if (changedRows(consumed) !== 1) throw new AuthorizationError();
  return pending;
}

/** Cancels the exact proposal with a CAS; expiry and replay are rejected. */
export async function cancelTelegramPendingAction(
  tx: Transaction,
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
  expected: TelegramPendingActionExpectation,
): Promise<void> {
  const now = Date.now();
  await authorizeTelegramAdmin(tx, env, actor, { lock: true });
  await findExpectedPendingAction(tx, actor, expected, now);
  const prepared = assertExpectation(expected);
  const at = isoTime(now);
  const cancelled = await tx
    .update(telegramPendingActions)
    .set({ status: "cancelled", cancelledAt: at })
    .where(
      and(
        eq(telegramPendingActions.nonce, expected.nonce),
        eq(telegramPendingActions.actorId, actor.actorId),
        eq(telegramPendingActions.chatId, actor.chatId),
        eq(telegramPendingActions.actionKind, prepared.kind),
        eq(telegramPendingActions.payloadJson, prepared.payloadJson),
        eq(telegramPendingActions.status, "pending"),
        gt(telegramPendingActions.expiresAt, at),
      ),
    );
  if (changedRows(cancelled) !== 1) throw new AuthorizationError();
}
