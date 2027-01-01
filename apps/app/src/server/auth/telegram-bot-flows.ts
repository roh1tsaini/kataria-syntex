/**
 * Guided button-and-question flows backed by `telegram_drafts`, so every
 * multi-step flow survives stateless Worker requests, handles double taps and
 * duplicate deliveries safely, and keeps two group members' flows separate.
 */
import { eq } from "drizzle-orm";
import { boolean, enum as zEnum, json, strictObject, string, uuid } from "zod";
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
  ACCESS_LEVEL_LABELS,
  ACCESS_LEVELS,
  USER_ROLES,
  USER_ROLE_LABELS,
  type AccessArea,
  type AccessLevel,
  type StaffAccess,
} from "@kataria-syntex/shared/access";
import {
  staffAccessSchema,
  type UserInput,
} from "@kataria-syntex/shared/users";
import {
  advanceTelegramDraft,
  cancelTelegramPendingAction,
  deleteTelegramDraft,
  isTelegramDraftExpired,
  parseTelegramDraftPayload,
  readTelegramDraft,
  replaceTelegramDraft,
  setTelegramDraftQuestion,
  telegramPendingActions,
  type TelegramDraftRow,
} from "../db/telegram-admin";
import { users } from "../db/schema";
import { normalizeEmail } from "../lib/identifier";
import { normalizePhone } from "../lib/phone";
import { samePhone } from "@kataria-syntex/shared/phone";
import type { TelegramInlineButton } from "../lib/telegram";
import {
  BOT_HOME_ROW,
  botAsk,
  botPerson,
  botPropose,
  botSend,
  botShow,
  botToast,
  botTrust,
  personRow,
  type BotContext,
} from "./telegram-bot-common";
import {
  botEditMenu,
  botMainMenu,
  botStaff,
  botUserDetails,
  botUserList,
} from "./telegram-bot-views";
import {
  telegramButtonLabel,
  telegramCompactActorId,
  telegramCompactId,
  telegramExpandActorId,
  type TelegramUpdate,
} from "./telegram-input";
import {
  accessDraftMessage,
  areaLevelsMessage,
  prompts,
  proposals,
  replies,
  searchResultsMessage,
  toasts,
} from "./telegram-messages";
import { listUsers } from "./users";

const setupDraftSchema = strictObject({});
const addDraftSchema = strictObject({
  name: string().max(100).optional(),
  phone: string().max(24).nullable().optional(),
  email: string().max(200).nullable().optional(),
  returnToReview: boolean().optional(),
  pendingNonce: uuid().optional(),
});
const editDraftSchema = strictObject({
  userId: uuid(),
  userName: string().max(100),
  field: zEnum(["name", "phone", "email"]),
  currentName: string().max(100),
  currentPhone: string().max(24).nullable(),
  currentEmail: string().max(200).nullable(),
});
const findDraftSchema = strictObject({});
const accessDraftSchema = strictObject({
  userId: uuid(),
  userName: string().max(100),
  before: staffAccessSchema,
  after: staffAccessSchema,
});

type AddDraft = {
  name?: string;
  phone?: string | null;
  email?: string | null;
  returnToReview?: boolean;
  pendingNonce?: string;
};

type Draft = Parameters<typeof replaceTelegramDraft>[1];

const EDIT_FIELDS = ["name", "phone", "email"] as const;
type EditField = (typeof EDIT_FIELDS)[number];

function cleanName(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .trim()
    .slice(0, 100);
}

// ── The actor's one draft in this chat ──────────────────────────────────────

const readDraft = ({ db, actor }: BotContext) =>
  readTelegramDraft(db, actor.actorId, actor.chatId);

/** Removes the draft, or with `row` only while it is still at that step. */
const dropDraft = ({ db, actor }: BotContext, row?: TelegramDraftRow) =>
  deleteTelegramDraft(db, actor.actorId, actor.chatId, row?.revision);

const startDraft = (
  { db, actor }: BotContext,
  kind: Draft["kind"],
  step: string,
  payload: Draft["payload"],
) =>
  replaceTelegramDraft(db, {
    actorId: actor.actorId,
    chatId: actor.chatId,
    kind,
    step,
    payload,
    updateId: actor.updateId,
  });

/** Null when another tap moved the draft first. */
const moveDraft = (
  { db, actor }: BotContext,
  row: TelegramDraftRow,
  step: string,
  payload: Draft["payload"],
) =>
  advanceTelegramDraft(db, {
    actorId: actor.actorId,
    chatId: actor.chatId,
    expectedRevision: row.revision,
    expectedKind: row.kind,
    expectedStep: row.step,
    step,
    payload,
    updateId: actor.updateId,
  });

/** In the group only a reply to this message counts as the answer. */
async function markQuestion(
  { db, actor }: BotContext,
  row: TelegramDraftRow,
  messageId: number | null | undefined,
) {
  if (messageId)
    await setTelegramDraftQuestion(
      db,
      actor.actorId,
      actor.chatId,
      row.revision,
      messageId,
    );
}

async function expireDraft(
  context: BotContext,
  row: TelegramDraftRow,
): Promise<true> {
  await dropDraft(context, row);
  await botShow(context, replies.draftExpired, [BOT_HOME_ROW]);
  return true;
}

function parseRevision(value: string | undefined): number | null {
  if (!value || !/^\d{1,9}$/.test(value)) return null;
  const rev = Number(value);
  return Number.isSafeInteger(rev) && rev > 0 ? rev : null;
}

function parseSmallIndex(value: string | undefined): number | null {
  if (!value || !/^\d{1,2}$/.test(value)) return null;
  return Number(value);
}

function ownerTag(context: BotContext): string {
  return telegramCompactActorId(context.actor.actorId);
}

/** Checks ownership encoded in draft buttons before touching any state. */
async function checkDraftOwner(
  context: BotContext,
  encodedOwner: string | undefined,
): Promise<boolean> {
  if (
    !encodedOwner ||
    telegramExpandActorId(encodedOwner) !== context.actor.actorId
  ) {
    await botToast(context, toasts.notYourFlow, true);
    return false;
  }
  return true;
}

/** Boolean-only uniqueness check so the group never learns who owns a phone/email. */
async function isIdentifierTaken(
  context: BotContext,
  type: "phone" | "email",
  value: string,
  excludeUserId?: string,
): Promise<boolean> {
  const column = type === "phone" ? users.phone : users.email;
  const existing = (
    await context.db
      .select({ id: users.id })
      .from(users)
      .where(eq(column, value))
      .limit(1)
  )[0];
  return !!existing && existing.id !== excludeUserId;
}

async function hasDeveloperAccount(context: BotContext): Promise<boolean> {
  const row = (
    await context.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "developer"))
      .limit(1)
  )[0];
  return !!row;
}

function hasAccessChanges(before: StaffAccess, after: StaffAccess): boolean {
  return (
    ACCESS_AREAS.some((area) => before[area] !== after[area]) ||
    before.delete !== after.delete
  );
}

/** Cancels a draft's pending confirmation when stepping back to Change something. */
async function cancelDraftPending(
  context: BotContext,
  nonce: string | undefined,
): Promise<void> {
  if (!nonce) return;
  const row = (
    await context.db
      .select()
      .from(telegramPendingActions)
      .where(eq(telegramPendingActions.nonce, nonce))
      .limit(1)
  )[0];
  if (
    !row ||
    row.status !== "pending" ||
    row.actorId !== context.actor.actorId ||
    row.chatId !== context.actor.chatId ||
    row.expiresAt <= new Date().toISOString()
  )
    return;
  try {
    await context.db.transaction((tx) =>
      cancelTelegramPendingAction(tx, context.env, context.actor, {
        kind: row.actionKind as "user.create",
        payload: json().parse(JSON.parse(row.payloadJson)),
        nonce,
      }),
    );
  } catch {
    // Already expired, consumed or cancelled; never block editing the draft.
  }
}

// ── Setup flow (private chat only) ──────────────────────────────────────────

const SETUP_REPLY_KEYBOARD = {
  type: "reply_keyboard" as const,
  keyboard: [
    [{ text: "Share my mobile number", request_contact: true }],
    [{ text: "Cancel" }],
  ],
  oneTime: true,
};

export async function startSetupFlow(context: BotContext): Promise<void> {
  if (botTrust(context) !== "developer") {
    await botShow(context, replies.setupPrivate, [BOT_HOME_ROW]);
    return;
  }
  let existing: { id: string; status: string } | undefined;
  try {
    existing = (
      await context.db
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.role, "developer"))
        .limit(1)
    )[0];
  } catch {
    await botShow(context, replies.dbDown, [
      [{ text: "💚 App health", callback_data: "menu:health" }],
      BOT_HOME_ROW,
    ]);
    return;
  }
  if (existing && existing.status !== "pending") {
    await botShow(context, replies.setupRefused, [BOT_HOME_ROW]);
    return;
  }
  const row = await startDraft(context, "setup", "phone", {});
  if (!row) return;
  const sentId = await botSend(
    context,
    prompts.setupPhone(),
    SETUP_REPLY_KEYBOARD,
  );
  await markQuestion(context, row, sentId);
}

// ── Add staff flow ──────────────────────────────────────────────────────────

function addStepControls(
  context: BotContext,
  step: "name" | "phone" | "email",
  rev: number,
  returnToReview: boolean,
): TelegramInlineButton[][] {
  const owner = ownerTag(context);
  if (step === "name") {
    return [
      [
        ...(returnToReview
          ? [{ text: "⬅️ Back", callback_data: `f:v:${rev}:${owner}` }]
          : []),
        { text: "Cancel", callback_data: `f:x:${rev}:${owner}` },
      ],
    ];
  }
  return [
    [{ text: "Skip", callback_data: `f:s:${rev}:${owner}` }],
    [
      {
        text: "⬅️ Back",
        callback_data: returnToReview
          ? `f:v:${rev}:${owner}`
          : `f:b:${rev}:${owner}`,
      },
      { text: "Cancel", callback_data: `f:x:${rev}:${owner}` },
    ],
  ];
}

async function promptAddStep(
  context: BotContext,
  row: TelegramDraftRow,
  step: "name" | "phone" | "email",
  draft: AddDraft,
  error?: string,
): Promise<void> {
  const trust = botTrust(context);
  const text =
    step === "name"
      ? prompts.addName(
          trust,
          context.actor.actorId,
          context.actor.firstName,
          error,
        )
      : step === "phone"
        ? prompts.addPhone(
            trust,
            context.actor.actorId,
            context.actor.firstName,
            draft.name ?? "",
            error,
          )
        : prompts.addEmail(
            trust,
            context.actor.actorId,
            context.actor.firstName,
            draft.name ?? "",
            draft.phone ?? null,
            error,
          );
  const placeholder =
    step === "name"
      ? "Ravi Kumar"
      : step === "phone"
        ? "98765 43210"
        : "ravi@example.com";
  const controls = addStepControls(
    context,
    step,
    row.revision,
    Boolean(draft.returnToReview),
  );
  const questionId = await botAsk(context, text, controls, placeholder);
  await markQuestion(context, row, questionId);
}

async function showAddReview(
  context: BotContext,
  draftRow: TelegramDraftRow,
  draft: AddDraft,
): Promise<void> {
  const name = draft.name ?? "";
  const phone = draft.phone ?? null;
  const email = draft.email ?? null;
  if (!name || (!phone && !email)) {
    const nextStep = !name ? "name" : !phone ? "phone" : "email";
    const moved = await moveDraft(context, draftRow, nextStep, {
      name,
      phone,
      email,
      returnToReview: false,
    });
    if (moved) {
      await promptAddStep(
        context,
        moved,
        nextStep,
        { name, phone, email },
        !name
          ? "Please enter their full name."
          : "A phone number or an email is needed so they can sign in.",
      );
    }
    return;
  }
  const input: UserInput = {
    name,
    phone,
    email,
    role: "staff",
    access: {
      orders: "hidden",
      job_work: "hidden",
      challans: "hidden",
      color_recipes: "hidden",
      masters: "hidden",
      delete: false,
    },
  };
  const owner = ownerTag(context);
  const nonce = await botPropose(
    context,
    { kind: "user.create", payload: { input } },
    proposals.add(input),
    {
      extraRows: () => [
        [
          {
            text: "Change something",
            callback_data: `f:k:${draftRow.revision + 1}:${owner}`,
          },
        ],
      ],
    },
  );
  if (!nonce) return;
  await moveDraft(context, draftRow, "review", {
    name,
    phone,
    email,
    returnToReview: false,
    pendingNonce: nonce,
  });
}

export async function startAddStaffFlow(context: BotContext): Promise<void> {
  botTrust(context);
  if (!(await hasDeveloperAccount(context))) {
    await botShow(context, replies.setupFirst, [BOT_HOME_ROW]);
    return;
  }
  const row = await startDraft(context, "add", "name", {});
  if (!row) return;
  await promptAddStep(context, row, "name", {});
}

// ── Edit details flow ───────────────────────────────────────────────────────

function editStepControls(
  context: BotContext,
  rev: number,
  canRemove: boolean,
): TelegramInlineButton[][] {
  const owner = ownerTag(context);
  const rows: TelegramInlineButton[][] = [];
  if (canRemove) {
    rows.push([{ text: "Remove it", callback_data: `f:r:${rev}:${owner}` }]);
  }
  rows.push([
    { text: "⬅️ Back", callback_data: `f:b:${rev}:${owner}` },
    { text: "Cancel", callback_data: `f:x:${rev}:${owner}` },
  ]);
  return rows;
}

export async function startEditFieldFlow(
  context: BotContext,
  userId: string,
  field: EditField,
): Promise<void> {
  const person = await botPerson(context, userId, "details");
  const payload = {
    userId: person.id,
    userName: person.name,
    field,
    currentName: person.name,
    currentPhone: person.phone,
    currentEmail: person.email,
  };
  const row = await startDraft(context, "edit", "value", payload);
  if (!row) return;
  await promptEditStep(context, row, payload);
}

async function promptEditStep(
  context: BotContext,
  row: TelegramDraftRow,
  draft: {
    userName: string;
    field: EditField;
    currentName: string;
    currentPhone: string | null;
    currentEmail: string | null;
  },
  error?: string,
): Promise<void> {
  const currentValue =
    draft.field === "name"
      ? draft.currentName
      : draft.field === "phone"
        ? draft.currentPhone
        : draft.currentEmail;
  const canRemove =
    (draft.field === "phone" &&
      draft.currentPhone !== null &&
      draft.currentEmail !== null) ||
    (draft.field === "email" &&
      draft.currentEmail !== null &&
      draft.currentPhone !== null);
  const placeholder =
    draft.field === "name"
      ? "Ravi Kumar"
      : draft.field === "phone"
        ? "98765 43210"
        : "ravi@example.com";
  const questionId = await botAsk(
    context,
    prompts.editField(
      botTrust(context),
      context.actor.actorId,
      context.actor.firstName,
      draft.userName,
      draft.field,
      currentValue,
      error,
    ),
    editStepControls(context, row.revision, canRemove),
    placeholder,
  );
  await markQuestion(context, row, questionId);
}

// ── Find a person flow ──────────────────────────────────────────────────────

async function askWhoToFind(
  context: BotContext,
  row: TelegramDraftRow,
  error?: string,
): Promise<void> {
  const questionId = await botAsk(
    context,
    prompts.findPerson(
      botTrust(context),
      context.actor.actorId,
      context.actor.firstName,
      error,
    ),
    editStepControls(context, row.revision, false),
    "Name or phone number",
  );
  await markQuestion(context, row, questionId);
}

export async function startFindPersonFlow(context: BotContext): Promise<void> {
  botTrust(context);
  const row = await startDraft(context, "find", "query", {});
  if (!row) return;
  await askWhoToFind(context, row);
}

// ── Access draft flow ───────────────────────────────────────────────────────

function accessOverviewKeyboard(
  context: BotContext,
  rev: number,
  before: StaffAccess,
  after: StaffAccess,
): TelegramInlineButton[][] {
  const owner = ownerTag(context);
  const rows: TelegramInlineButton[][] = ACCESS_AREAS.map((area, index) => {
    const label =
      before[area] !== after[area]
        ? `${ACCESS_AREA_LABELS[area]}: ${ACCESS_LEVEL_LABELS[before[area]]} → ${ACCESS_LEVEL_LABELS[after[area]]}`
        : `${ACCESS_AREA_LABELS[area]}: ${ACCESS_LEVEL_LABELS[after[area]]}`;
    return [
      {
        text: telegramButtonLabel(label),
        callback_data: `aa:${index}:${rev}:${owner}`,
      },
    ];
  });
  const deleteLabel =
    before.delete !== after.delete
      ? `Delete: ${before.delete ? "On" : "Off"} → ${after.delete ? "On" : "Off"}`
      : `Delete: ${after.delete ? "On" : "Off"}`;
  rows.push([{ text: deleteLabel, callback_data: `ad:${rev}:${owner}` }]);
  if (hasAccessChanges(before, after)) {
    rows.push([
      { text: "Save changes", callback_data: `as:${rev}:${owner}` },
      { text: "Leave without saving", callback_data: `ax:${rev}:${owner}` },
    ]);
  } else {
    rows.push([{ text: "⬅️ Back", callback_data: `ax:${rev}:${owner}` }]);
  }
  return rows;
}

const showAccessOverview = (
  context: BotContext,
  row: TelegramDraftRow,
  name: string,
  before: StaffAccess,
  after: StaffAccess,
) =>
  botShow(
    context,
    accessDraftMessage(name, before, after),
    accessOverviewKeyboard(context, row.revision, before, after),
  );

export async function startAccessDraftFlow(
  context: BotContext,
  userId: string,
): Promise<void> {
  const person = await botStaff(context, userId);
  const payload = {
    userId: person.id,
    userName: person.name,
    before: person.access,
    after: person.access,
  };
  const row = await startDraft(context, "access", "overview", payload);
  if (!row) return;
  await showAccessOverview(
    context,
    row,
    person.name,
    person.access,
    person.access,
  );
}

// ── Draft cancellation & cleanup ────────────────────────────────────────────

export async function cancelActiveDraft(context: BotContext): Promise<void> {
  const row = await readDraft(context);
  if (!row) {
    await botShow(context, replies.nothingOpen, [BOT_HOME_ROW]);
    return;
  }
  if (row.kind === "add") {
    const parsed = parseTelegramDraftPayload(row, addDraftSchema);
    if (parsed?.payload.pendingNonce) {
      await cancelDraftPending(context, parsed.payload.pendingNonce);
    }
  }
  await dropDraft(context);
  if (row.kind === "setup") {
    await botSend(context, replies.setupKeyboardClosed, {
      type: "remove_keyboard",
    });
    await botMainMenu(context);
    return;
  }
  await botShow(
    context,
    row.kind === "access" ? replies.leftWithoutSaving : replies.cancelled,
    [BOT_HOME_ROW],
  );
}

/**
 * Going to another screen drops an unfinished question, so a later message is
 * never taken as its answer. A waiting confirmation keeps its own expiry.
 */
export async function leaveDraft(context: BotContext): Promise<void> {
  try {
    await dropDraft(context);
  } catch {
    // The menu still answers while the database is down.
  }
}

/** Clears an add-staff draft when its confirmation finishes or is cancelled. */
export async function clearDraftForPending(
  context: BotContext,
  nonce: string,
): Promise<void> {
  const row = await readDraft(context);
  if (!row || row.kind !== "add") return;
  const parsed = parseTelegramDraftPayload(row, addDraftSchema);
  if (parsed?.payload.pendingNonce === nonce) {
    await dropDraft(context, row);
  }
}

// ── Callback dispatcher for draft buttons ───────────────────────────────────

export async function handleDraftCallback(
  context: BotContext,
  parts: readonly string[],
): Promise<boolean> {
  const [kind, p1, p2, p3, p4] = parts;
  if (
    kind !== "f" &&
    kind !== "aa" &&
    kind !== "al" &&
    kind !== "ab" &&
    kind !== "ad" &&
    kind !== "as" &&
    kind !== "ax"
  ) {
    return false;
  }
  if (kind === "f") {
    return handleFlowButton(context, p1, p2, p3, p4);
  }
  return handleAccessButton(context, kind, p1, p2, p3, p4);
}

/** The draft a tapped button belongs to. An old button says so and does nothing. */
async function loadActiveDraft(
  context: BotContext,
  revision: number | null,
  kind?: string,
): Promise<TelegramDraftRow | null> {
  const row = await readDraft(context);
  if (row && isTelegramDraftExpired(row)) {
    await botToast(context);
    await expireDraft(context, row);
    return null;
  }
  // Telegram sent the same tap again: the first one is already answered.
  if (row?.lastUpdateId === context.actor.updateId) return null;
  if (!row || row.revision !== revision || (kind && row.kind !== kind)) {
    await botToast(context, toasts.staleStep);
    return null;
  }
  return row;
}

async function handleFlowButton(
  context: BotContext,
  action: string | undefined,
  p2: string | undefined,
  p3: string | undefined,
  p4: string | undefined,
): Promise<boolean> {
  const ownerEncoded = action === "p" ? p4 : p3;
  const rev = parseRevision(action === "p" ? p3 : p2);
  if (!(await checkDraftOwner(context, ownerEncoded))) return true;
  if (!action || !rev) {
    await botToast(context, toasts.staleStep);
    return true;
  }
  const row = await loadActiveDraft(context, rev);
  if (!row) return true;

  if (action === "x") {
    if (row.kind === "add") {
      const parsed = parseTelegramDraftPayload(row, addDraftSchema);
      if (parsed?.payload.pendingNonce) {
        await cancelDraftPending(context, parsed.payload.pendingNonce);
      }
    }
    const deleted = await dropDraft(context, row);
    if (!deleted) return true;
    await botShow(context, replies.cancelled, [BOT_HOME_ROW]);
    return true;
  }

  if (row.kind === "find" && action === "b") {
    await dropDraft(context, row);
    await botUserList(context);
    return true;
  }

  if (row.kind === "edit") {
    const parsed = parseTelegramDraftPayload(row, editDraftSchema);
    if (!parsed) return expireDraft(context, row);
    if (action === "b") {
      await dropDraft(context, row);
      await botEditMenu(context, parsed.payload.userId);
      return true;
    }
    if (action === "r") {
      const person = await botPerson(context, parsed.payload.userId, "details");
      const otherExists =
        parsed.payload.field === "phone"
          ? person.email !== null
          : person.phone !== null;
      if (parsed.payload.field === "name" || !otherExists) {
        await promptEditStep(
          context,
          row,
          parsed.payload,
          "You need at least a phone number or an email so they can sign in.",
        );
        return true;
      }
      const deleted = await dropDraft(context, row);
      if (!deleted) return true;
      const patch: { phone: null } | { email: null } =
        parsed.payload.field === "phone" ? { phone: null } : { email: null };
      const after = { ...person, ...patch };
      await botPropose(
        context,
        { kind: "user.update", payload: { userId: person.id, patch } },
        proposals.edit(person, after, true),
        {
          extraRows: () => [personRow(person.id)],
        },
      );
      return true;
    }
  }

  if (row.kind !== "add") {
    await botToast(context, toasts.staleStep);
    return true;
  }
  const parsed = parseTelegramDraftPayload(row, addDraftSchema);
  if (!parsed) return expireDraft(context, row);
  const draft = parsed.payload;

  if (action === "k" && row.step === "review") {
    await cancelDraftPending(context, draft.pendingNonce);
    const nextDraft: AddDraft = {
      name: draft.name,
      phone: draft.phone ?? null,
      email: draft.email ?? null,
    };
    const moved = await moveDraft(context, row, "pick_change", nextDraft);
    if (!moved) return true;
    const owner = ownerTag(context);
    await botShow(
      context,
      prompts.addPickChange({
        name: nextDraft.name ?? "",
        phone: nextDraft.phone ?? null,
        email: nextDraft.email ?? null,
      }),
      [
        [
          { text: "Name", callback_data: `f:p:0:${moved.revision}:${owner}` },
          { text: "Phone", callback_data: `f:p:1:${moved.revision}:${owner}` },
          { text: "Email", callback_data: `f:p:2:${moved.revision}:${owner}` },
        ],
        [
          {
            text: "⬅️ Back to review",
            callback_data: `f:v:${moved.revision}:${owner}`,
          },
          { text: "Cancel", callback_data: `f:x:${moved.revision}:${owner}` },
        ],
      ],
    );
    return true;
  }

  if (action === "p" && row.step === "pick_change") {
    const fieldIndex = parseSmallIndex(p2);
    const field = fieldIndex !== null ? EDIT_FIELDS[fieldIndex] : undefined;
    if (!field) {
      await botToast(context, toasts.staleStep);
      return true;
    }
    const nextDraft: AddDraft = {
      name: draft.name,
      phone: draft.phone ?? null,
      email: draft.email ?? null,
      returnToReview: true,
    };
    const moved = await moveDraft(context, row, field, nextDraft);
    if (!moved) return true;
    await promptAddStep(context, moved, field, nextDraft);
    return true;
  }

  if (action === "v" && (row.step === "pick_change" || draft.returnToReview)) {
    await showAddReview(context, row, draft);
    return true;
  }

  if (action === "b") {
    const previous =
      row.step === "email" ? "phone" : row.step === "phone" ? "name" : null;
    if (!previous) {
      await botToast(context, toasts.staleStep);
      return true;
    }
    const moved = await moveDraft(context, row, previous, {
      ...draft,
      returnToReview: false,
    });
    if (!moved) return true;
    await promptAddStep(context, moved, previous, draft);
    return true;
  }

  if (action === "s" && (row.step === "phone" || row.step === "email")) {
    if (row.step === "phone") {
      if (draft.returnToReview && !draft.email) {
        await promptAddStep(
          context,
          row,
          "phone",
          draft,
          "A phone number or an email is needed so they can sign in. Enter a mobile number, or tap Back to review.",
        );
        return true;
      }
      const nextDraft: AddDraft = { ...draft, phone: null };
      if (draft.returnToReview) {
        await showAddReview(context, row, nextDraft);
        return true;
      }
      const moved = await moveDraft(context, row, "email", nextDraft);
      if (!moved) return true;
      await promptAddStep(context, moved, "email", nextDraft);
      return true;
    }
    // Skipping email: at least one of phone or email is required.
    if (!draft.phone) {
      await promptAddStep(
        context,
        row,
        "email",
        draft,
        "A phone number or an email is needed so they can sign in. Type an email address, or tap Back to add a phone number.",
      );
      return true;
    }
    await showAddReview(context, row, { ...draft, email: null });
    return true;
  }

  await botToast(context, toasts.staleStep);
  return true;
}

async function handleAccessButton(
  context: BotContext,
  kind: "aa" | "al" | "ab" | "ad" | "as" | "ax",
  p1: string | undefined,
  p2: string | undefined,
  p3: string | undefined,
  p4: string | undefined,
): Promise<boolean> {
  const ownerEncoded = kind === "al" ? p4 : kind === "aa" ? p3 : p2;
  const rev = parseRevision(kind === "al" ? p3 : kind === "aa" ? p2 : p1);
  if (!(await checkDraftOwner(context, ownerEncoded))) return true;
  const row = await loadActiveDraft(context, rev, "access");
  if (!row) return true;
  const parsed = parseTelegramDraftPayload(row, accessDraftSchema);
  if (!parsed) return expireDraft(context, row);
  const { userId, userName, before, after } = parsed.payload;
  // Recheck authority on every access draft step.
  await botStaff(context, userId);

  if (kind === "ax") {
    const deleted = await dropDraft(context, row);
    if (!deleted) return true;
    if (hasAccessChanges(before, after)) {
      await botShow(context, replies.leftWithoutSaving, [
        personRow(userId, "👤 Open person"),
        BOT_HOME_ROW,
      ]);
    } else {
      await botUserDetails(context, userId);
    }
    return true;
  }

  if (kind === "ab") {
    const moved = await moveDraft(context, row, "overview", parsed.payload);
    if (moved)
      await showAccessOverview(context, moved, userName, before, after);
    return true;
  }

  if (kind === "aa") {
    const areaIndex = parseSmallIndex(p1);
    const area: AccessArea | undefined =
      areaIndex !== null ? ACCESS_AREAS[areaIndex] : undefined;
    if (!area || areaIndex === null) {
      await botToast(context, toasts.staleStep);
      return true;
    }
    const moved = await moveDraft(
      context,
      row,
      `area:${areaIndex}`,
      parsed.payload,
    );
    if (!moved) return true;
    const owner = ownerTag(context);
    await botShow(
      context,
      areaLevelsMessage(userName, area, after[area], ACCESS_LEVELS),
      [
        ACCESS_LEVELS.map((level, levelIndex) => ({
          text: `${after[area] === level ? "✓ " : ""}${ACCESS_LEVEL_LABELS[level]}`,
          callback_data: `al:${areaIndex}:${levelIndex}:${moved.revision}:${owner}`,
        })),
        [
          {
            text: "⬅️ Back",
            callback_data: `ab:${moved.revision}:${owner}`,
          },
        ],
      ],
    );
    return true;
  }

  if (kind === "al") {
    const areaIndex = parseSmallIndex(p1);
    const levelIndex = parseSmallIndex(p2);
    const area = areaIndex !== null ? ACCESS_AREAS[areaIndex] : undefined;
    const level: AccessLevel | undefined =
      area && levelIndex !== null ? ACCESS_LEVELS[levelIndex] : undefined;
    if (!area || !level) {
      await botToast(context, toasts.staleStep);
      return true;
    }
    const nextAfter: StaffAccess = { ...after, [area]: level };
    const moved = await moveDraft(context, row, "overview", {
      ...parsed.payload,
      after: nextAfter,
    });
    if (moved)
      await showAccessOverview(context, moved, userName, before, nextAfter);
    return true;
  }

  if (kind === "ad") {
    const nextAfter: StaffAccess = { ...after, delete: !after.delete };
    const moved = await moveDraft(context, row, "overview", {
      ...parsed.payload,
      after: nextAfter,
    });
    if (moved)
      await showAccessOverview(context, moved, userName, before, nextAfter);
    return true;
  }

  // kind === "as": Save changes -> ONE confirmation for the whole diff.
  if (!hasAccessChanges(before, after)) {
    await dropDraft(context, row);
    await botShow(context, replies.noChanges, [
      personRow(userId, "👤 Open person"),
      BOT_HOME_ROW,
    ]);
    return true;
  }
  const patch: Record<string, AccessLevel | boolean> = {};
  for (const area of ACCESS_AREAS) {
    if (before[area] !== after[area]) patch[area] = after[area];
  }
  if (before.delete !== after.delete) patch.delete = after.delete;
  const deleted = await dropDraft(context, row);
  if (!deleted) return true;
  await botPropose(
    context,
    {
      kind: "user.update",
      payload: { userId, patch: { access: patch } },
    },
    proposals.accessChanges(userName, before, after),
    {
      extraRows: () => [personRow(userId)],
    },
  );
  return true;
}

// ── Typed message / contact handler for active drafts ───────────────────────

/**
 * Handles a typed answer or shared contact for the actor's active draft.
 * Returns true if the message belonged to a draft (answered or rejected).
 * In the group, only a reply to the draft's exact question message counts.
 */
export async function handleDraftMessage(
  context: BotContext,
  message: NonNullable<TelegramUpdate["message"]>,
): Promise<boolean> {
  const trust = botTrust(context);
  const row = await readDraft(context);
  if (!row) return false;
  if (row.lastUpdateId === context.actor.updateId) return true;
  if (trust === "group") {
    const replyTo = message.reply_to_message;
    if (
      !row.questionMessageId ||
      !replyTo?.message_id ||
      replyTo.message_id !== row.questionMessageId ||
      (replyTo.from && !replyTo.from.is_bot)
    ) {
      return false;
    }
  }
  if (isTelegramDraftExpired(row)) {
    await dropDraft(context, row);
    if (row.kind === "setup") {
      await botSend(context, replies.draftExpired, { type: "remove_keyboard" });
    } else {
      await botSend(context, replies.draftExpired, [BOT_HOME_ROW]);
    }
    return true;
  }
  switch (row.kind) {
    case "setup":
      return handleSetupAnswer(context, row, message);
    case "add":
      return handleAddAnswer(context, row, message.text ?? "");
    case "edit":
      return handleEditAnswer(context, row, message.text ?? "");
    case "find":
      return handleFindAnswer(context, row, message.text ?? "");
    case "access":
      return false;
    default:
      return false;
  }
}

async function handleSetupAnswer(
  context: BotContext,
  row: TelegramDraftRow,
  message: NonNullable<TelegramUpdate["message"]>,
): Promise<boolean> {
  if (!parseTelegramDraftPayload(row, setupDraftSchema)) return false;
  const text = (message.text ?? "").trim();
  if (text.toLowerCase() === "cancel") {
    await dropDraft(context, row);
    await botSend(context, replies.setupKeyboardClosed, {
      type: "remove_keyboard",
    });
    await botMainMenu(context);
    return true;
  }
  let rawPhone: string | null = null;
  if (message.contact) {
    const ownerId = Number(context.actor.actorId);
    if (message.contact.user_id !== ownerId) {
      const sentId = await botSend(
        context,
        prompts.setupContactWrongPerson(),
        SETUP_REPLY_KEYBOARD,
      );
      await markQuestion(context, row, sentId);
      return true;
    }
    // Telegram gives the whole number, sometimes without its plus.
    rawPhone = `+${message.contact.phone_number.replace(/\D/g, "")}`;
  } else {
    rawPhone = text;
  }
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  if (!phone) {
    const sentId = await botSend(
      context,
      prompts.setupPhone(
        "That mobile number does not look right. Please try 10 digits, like 98765 43210. Outside India, start with + and the country code.",
      ),
      SETUP_REPLY_KEYBOARD,
    );
    await markQuestion(context, row, sentId);
    return true;
  }
  const deleted = await dropDraft(context, row);
  if (!deleted) return true;
  await botSend(context, replies.setupKeyboardCleared(phone), {
    type: "remove_keyboard",
  });
  await botPropose(
    context,
    { kind: "developer.setup", payload: { phone } },
    proposals.setup(phone),
    { sendNew: true },
  );
  return true;
}

async function handleAddAnswer(
  context: BotContext,
  row: TelegramDraftRow,
  rawText: string,
): Promise<boolean> {
  const parsed = parseTelegramDraftPayload(row, addDraftSchema);
  if (!parsed) return false;
  const draft = parsed.payload;
  if (row.step !== "name" && row.step !== "phone" && row.step !== "email")
    return false;
  const text = rawText.trim();

  if (row.step === "name") {
    const name = cleanName(text);
    if (!name) {
      await promptAddStep(
        context,
        row,
        "name",
        draft,
        "Please type their full name (for example: Ravi Kumar).",
      );
      return true;
    }
    const nextDraft: AddDraft = { ...draft, name };
    if (draft.returnToReview) {
      await showAddReview(context, row, nextDraft);
      return true;
    }
    const moved = await moveDraft(context, row, "phone", nextDraft);
    if (!moved) return true;
    await promptAddStep(context, moved, "phone", nextDraft);
    return true;
  }

  if (row.step === "phone") {
    const phone = normalizePhone(text);
    if (!phone) {
      await promptAddStep(
        context,
        row,
        "phone",
        draft,
        "That mobile number does not look right. Try 10 digits like 98765 43210, or + and the country code outside India. You can also tap Skip.",
      );
      return true;
    }
    if (await isIdentifierTaken(context, "phone", phone)) {
      await promptAddStep(
        context,
        row,
        "phone",
        draft,
        "Another account already uses that mobile number. Try a different one, or tap Skip.",
      );
      return true;
    }
    const nextDraft: AddDraft = { ...draft, phone };
    if (draft.returnToReview) {
      await showAddReview(context, row, nextDraft);
      return true;
    }
    const moved = await moveDraft(context, row, "email", nextDraft);
    if (!moved) return true;
    await promptAddStep(context, moved, "email", nextDraft);
    return true;
  }

  // step === "email"
  const email = normalizeEmail(text);
  if (!email) {
    await promptAddStep(
      context,
      row,
      "email",
      draft,
      "That email does not look right. Try something like ravi@example.com, or tap Skip.",
    );
    return true;
  }
  if (await isIdentifierTaken(context, "email", email)) {
    await promptAddStep(
      context,
      row,
      "email",
      draft,
      "Another account already uses that email. Try a different one, or tap Skip.",
    );
    return true;
  }
  await showAddReview(context, row, { ...draft, email });
  return true;
}

async function handleEditAnswer(
  context: BotContext,
  row: TelegramDraftRow,
  rawText: string,
): Promise<boolean> {
  const parsed = parseTelegramDraftPayload(row, editDraftSchema);
  if (!parsed) return false;
  const draft = parsed.payload;
  const person = await botPerson(context, draft.userId, "details");
  const text = rawText.trim();

  let patch: { name?: string; phone?: string | null; email?: string | null };
  let same = false;
  if (draft.field === "name") {
    const name = cleanName(text);
    if (!name) {
      await promptEditStep(
        context,
        row,
        draft,
        "Please type a full name (for example: Ravi Kumar).",
      );
      return true;
    }
    same = name === person.name;
    patch = { name };
  } else if (draft.field === "phone") {
    const phone = normalizePhone(text);
    if (!phone) {
      await promptEditStep(
        context,
        row,
        draft,
        "That mobile number does not look right. Try 10 digits like 98765 43210, or + and the country code outside India.",
      );
      return true;
    }
    if (await isIdentifierTaken(context, "phone", phone, person.id)) {
      await promptEditStep(
        context,
        row,
        draft,
        "Another account already uses that mobile number. Try a different one.",
      );
      return true;
    }
    same = samePhone(phone, person.phone);
    patch = { phone };
  } else {
    const email = normalizeEmail(text);
    if (!email) {
      await promptEditStep(
        context,
        row,
        draft,
        "That email does not look right. Try something like ravi@example.com.",
      );
      return true;
    }
    if (await isIdentifierTaken(context, "email", email, person.id)) {
      await promptEditStep(
        context,
        row,
        draft,
        "Another account already uses that email. Try a different one.",
      );
      return true;
    }
    same = email === person.email;
    patch = { email };
  }

  const deleted = await dropDraft(context, row);
  if (!deleted) return true;
  if (same) {
    await botSend(context, replies.sameAsBefore, [
      personRow(person.id),
      BOT_HOME_ROW,
    ]);
    return true;
  }
  const after = { ...person, ...patch };
  const signsOut = draft.field === "phone" || draft.field === "email";
  await botPropose(
    context,
    { kind: "user.update", payload: { userId: person.id, patch } },
    proposals.edit(person, after, signsOut),
    {
      sendNew: true,
      extraRows: () => [personRow(person.id)],
    },
  );
  return true;
}

async function handleFindAnswer(
  context: BotContext,
  row: TelegramDraftRow,
  rawText: string,
): Promise<boolean> {
  if (!parseTelegramDraftPayload(row, findDraftSchema)) return false;
  const query = cleanName(rawText);
  if (!query) {
    await askWhoToFind(
      context,
      row,
      "Please type at least one letter or digit.",
    );
    return true;
  }
  const deleted = await dropDraft(context, row);
  if (!deleted) return true;
  const roles =
    botTrust(context) === "developer"
      ? USER_ROLES
      : USER_ROLES.filter((role) => role !== "developer");
  const people = await listUsers(context.db, roles);
  const folded = query.toLowerCase();
  const digits = query.replace(/\D/g, "");
  const normalizedPhone = normalizePhone(query);
  const matches = people.filter((person) => {
    if (person.name.toLowerCase().includes(folded)) return true;
    if (person.email?.toLowerCase().includes(folded)) return true;
    if (person.phone) {
      if (normalizedPhone && person.phone === normalizedPhone) return true;
      if (
        digits.length >= 3 &&
        person.phone.replace(/\D/g, "").includes(digits)
      )
        return true;
    }
    return false;
  });
  const keyboard: TelegramInlineButton[][] = matches.slice(0, 15).map((p) => [
    {
      text: telegramButtonLabel(
        `${p.name} · ${USER_ROLE_LABELS[p.role]}${p.status === "disabled" ? " · Blocked" : ""}`,
      ),
      callback_data: `users:${telegramCompactId(p.id)}`,
    },
  ]);
  keyboard.push(
    [
      { text: "🔍 Search again", callback_data: "flow:find" },
      { text: "👥 People", callback_data: "menu:users" },
    ],
    BOT_HOME_ROW,
  );
  await botSend(context, searchResultsMessage(query, matches.length), keyboard);
  return true;
}
