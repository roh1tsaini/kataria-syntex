import { and, eq, gt, isNull, ne, or } from "drizzle-orm";
import {
  index,
  int,
  mysqlTable,
  primaryKey,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { string, type ZodType } from "zod";
import {
  assertVerifiedTelegramActor,
  telegramTrust,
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
    // The developer's private chat or the trusted group the command came from.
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

/**
 * Unfinished Telegram button/question flows, one per person and chat.
 * Workers are stateless, so multi-step flows and access drafts live here.
 */
export const telegramDrafts = mysqlTable(
  "telegram_drafts",
  {
    actorId: varchar("actor_id", { length: 16 }).notNull(),
    chatId: varchar("chat_id", { length: 17 }).notNull(),
    kind: varchar("kind", { length: 24 }).notNull(),
    step: varchar("step", { length: 24 }).notNull(),
    payloadJson: text("payload_json").notNull(),
    questionMessageId: int("question_message_id"),
    // Increments on every write so double taps cannot advance a flow twice.
    revision: int("revision").notNull().default(1),
    // Last Telegram update_id applied, so duplicate webhook deliveries are ignored.
    lastUpdateId: varchar("last_update_id", { length: 20 }),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    expiresAt: varchar("expires_at", { length: 24 }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.actorId, table.chatId] }),
    index("idx_telegram_drafts_expiry").on(
      table.expiresAt,
      table.actorId,
      table.chatId,
    ),
  ],
);

export const TELEGRAM_DRAFT_TTL_MS = 15 * 60_000;
const MAX_DRAFT_BYTES = 8_192;

export type TelegramDraftRow = {
  actorId: string;
  chatId: string;
  kind: string;
  step: string;
  payloadJson: string;
  questionMessageId: number | null;
  revision: number;
  lastUpdateId: string | null;
  updatedAt: string;
  expiresAt: string;
};

export type ParsedTelegramDraft<T> = {
  actorId: string;
  chatId: string;
  kind: string;
  step: string;
  payload: T;
  questionMessageId: number | null;
  revision: number;
  lastUpdateId: string | null;
  updatedAt: string;
  expiresAt: string;
};

export function parseTelegramDraftPayload<T>(
  row: TelegramDraftRow,
  schema: ZodType<T>,
): ParsedTelegramDraft<T> | null {
  if (new TextEncoder().encode(row.payloadJson).byteLength > MAX_DRAFT_BYTES)
    return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.payloadJson);
  } catch {
    return null;
  }
  const checked = schema.safeParse(parsed);
  if (!checked.success) return null;
  return {
    actorId: row.actorId,
    chatId: row.chatId,
    kind: row.kind,
    step: row.step,
    payload: checked.data,
    questionMessageId: row.questionMessageId,
    revision: row.revision,
    lastUpdateId: row.lastUpdateId,
    updatedAt: row.updatedAt,
    expiresAt: row.expiresAt,
  };
}

export async function readTelegramDraft(
  db: Db,
  actorId: string,
  chatId: string,
): Promise<TelegramDraftRow | null> {
  const row = (
    await db
      .select()
      .from(telegramDrafts)
      .where(
        and(
          eq(telegramDrafts.actorId, actorId),
          eq(telegramDrafts.chatId, chatId),
        ),
      )
      .limit(1)
  )[0];
  return row ?? null;
}

/**
 * Starts or replaces the active flow for this person and chat. Returns null
 * when this exact update_id already created or updated the row.
 */
export async function replaceTelegramDraft(
  db: {
    transaction: <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;
  },
  input: {
    actorId: string;
    chatId: string;
    kind: string;
    step: string;
    payload: unknown;
    questionMessageId?: number | null;
    updateId: string;
  },
  now = Date.now(),
): Promise<TelegramDraftRow | null> {
  const payloadJson = JSON.stringify(input.payload);
  if (new TextEncoder().encode(payloadJson).byteLength > MAX_DRAFT_BYTES)
    throw new Error("invalid_telegram_draft");
  const updatedAt = isoTime(now);
  const expiresAt = isoTime(now + TELEGRAM_DRAFT_TTL_MS);
  const existingKey = string().min(1).max(20).parse(input.updateId);
  return db.transaction(async (tx) => {
    const existing = (
      await tx
        .select({
          lastUpdateId: telegramDrafts.lastUpdateId,
          revision: telegramDrafts.revision,
        })
        .from(telegramDrafts)
        .where(
          and(
            eq(telegramDrafts.actorId, input.actorId),
            eq(telegramDrafts.chatId, input.chatId),
          ),
        )
        .limit(1)
        .for("update")
    )[0];
    if (existing?.lastUpdateId === existingKey) return null;
    const revision = existing ? existing.revision + 1 : 1;
    await tx
      .delete(telegramDrafts)
      .where(
        and(
          eq(telegramDrafts.actorId, input.actorId),
          eq(telegramDrafts.chatId, input.chatId),
        ),
      );
    const row: TelegramDraftRow = {
      actorId: input.actorId,
      chatId: input.chatId,
      kind: input.kind,
      step: input.step,
      payloadJson,
      questionMessageId: input.questionMessageId ?? null,
      revision,
      lastUpdateId: existingKey,
      updatedAt,
      expiresAt,
    };
    await tx.insert(telegramDrafts).values(row);
    return row;
  });
}

/**
 * Advances an existing draft using compare-and-set on revision, step, expiry
 * and last_update_id, so concurrent taps or duplicate updates never advance twice.
 */
export async function advanceTelegramDraft(
  db: Db,
  input: {
    actorId: string;
    chatId: string;
    expectedRevision: number;
    expectedKind: string;
    expectedStep: string;
    step: string;
    payload: unknown;
    questionMessageId?: number | null;
    updateId: string;
  },
  now = Date.now(),
): Promise<TelegramDraftRow | null> {
  const payloadJson = JSON.stringify(input.payload);
  if (new TextEncoder().encode(payloadJson).byteLength > MAX_DRAFT_BYTES)
    throw new Error("invalid_telegram_draft");
  const updatedAt = isoTime(now);
  const expiresAt = isoTime(now + TELEGRAM_DRAFT_TTL_MS);
  const nextRevision = input.expectedRevision + 1;
  const result = await db
    .update(telegramDrafts)
    .set({
      step: input.step,
      payloadJson,
      questionMessageId: input.questionMessageId ?? null,
      revision: nextRevision,
      lastUpdateId: input.updateId,
      updatedAt,
      expiresAt,
    })
    .where(
      and(
        eq(telegramDrafts.actorId, input.actorId),
        eq(telegramDrafts.chatId, input.chatId),
        eq(telegramDrafts.kind, input.expectedKind),
        eq(telegramDrafts.step, input.expectedStep),
        eq(telegramDrafts.revision, input.expectedRevision),
        gt(telegramDrafts.expiresAt, updatedAt),
        or(
          isNull(telegramDrafts.lastUpdateId),
          ne(telegramDrafts.lastUpdateId, input.updateId),
        ),
      ),
    );
  if (changedRows(result) !== 1) return null;
  return {
    actorId: input.actorId,
    chatId: input.chatId,
    kind: input.expectedKind,
    step: input.step,
    payloadJson,
    questionMessageId: input.questionMessageId ?? null,
    revision: nextRevision,
    lastUpdateId: input.updateId,
    updatedAt,
    expiresAt,
  };
}

/** Updates only the stored question message id on the current revision. */
export async function setTelegramDraftQuestion(
  db: Db,
  actorId: string,
  chatId: string,
  revision: number,
  questionMessageId: number,
): Promise<void> {
  await db
    .update(telegramDrafts)
    .set({ questionMessageId })
    .where(
      and(
        eq(telegramDrafts.actorId, actorId),
        eq(telegramDrafts.chatId, chatId),
        eq(telegramDrafts.revision, revision),
      ),
    );
}

/** Clears the active draft for this person and chat (optionally matching revision). */
export async function deleteTelegramDraft(
  db: Db,
  actorId: string,
  chatId: string,
  expectedRevision?: number,
): Promise<boolean> {
  const result = await db
    .delete(telegramDrafts)
    .where(
      and(
        eq(telegramDrafts.actorId, actorId),
        eq(telegramDrafts.chatId, chatId),
        expectedRevision === undefined
          ? undefined
          : eq(telegramDrafts.revision, expectedRevision),
      ),
    );
  return changedRows(result) > 0;
}

export function isTelegramDraftExpired(
  row: TelegramDraftRow,
  now = Date.now(),
): boolean {
  const expiresAt = Date.parse(row.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= now;
}

const TELEGRAM_ACTION_KINDS = [
  "developer.setup",
  "user.create",
  "user.update",
  "user.block",
  "user.unblock",
  "user.reset",
  "user.code",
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

/** Creates a single-use confirmation proposal for a trusted person. */
export async function createTelegramPendingAction(
  db: Transaction,
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
  action: TelegramActionInput,
): Promise<TelegramPendingAction | null> {
  telegramTrust(env, actor);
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

/** Consumes the exact proposal with a single-use CAS inside the caller's transaction. */
export async function consumeTelegramPendingAction(
  tx: Transaction,
  env: TelegramAuthorityEnvironment,
  actor: TelegramActor,
  expected: TelegramPendingActionExpectation,
): Promise<TelegramPendingAction> {
  const now = Date.now();
  telegramTrust(env, actor);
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
  telegramTrust(env, actor);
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
