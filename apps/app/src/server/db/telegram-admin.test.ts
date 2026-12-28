import { describe, expect, test } from "bun:test";
import { telegramPendingActions } from "./telegram-admin";
import {
  cancelTelegramPendingAction,
  consumeTelegramPendingAction,
  createTelegramPendingAction,
  type TelegramPendingActionExpectation,
} from "./telegram-admin";
import type { Transaction } from "../lib/db";
import { AuthorizationError } from "../auth/errors";
import {
  createTelegramActor,
  type TelegramAuthorityEnvironment,
} from "../auth/telegram-authority";

const env: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_GROUP_ID: "-100999",
  TELEGRAM_WEBHOOK_SECRET: "fixed-test-secret".padEnd(32, "x"),
};

type PendingRow = {
  nonce: string;
  sourceUpdateId: string;
  actorId: string;
  chatId: string;
  actionKind: string;
  payloadJson: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  consumedAt: string | null;
  cancelledAt: string | null;
};

type MockState = {
  pending: PendingRow | null;
};

/** The developer in private chat; anyone else speaks in the trusted group. */
function actor(actorId: number, updateId: number) {
  const now = Date.now();
  const developer = actorId === 12345;
  const result = createTelegramActor(
    env,
    env.TELEGRAM_WEBHOOK_SECRET,
    {
      updateId,
      actorId,
      chatId: developer ? actorId : -100999,
      chatType: developer ? "private" : "supergroup",
      messageTimestamp: Math.floor(now / 1000),
    },
    now,
  );
  if (!result) throw new Error("actor_factory_failed");
  return result;
}

function mockDb(state: MockState): Transaction {
  const selectedRows = (table: unknown) => {
    if (table === telegramPendingActions && state.pending)
      return [state.pending];
    return [];
  };

  return {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => {
            const rows = selectedRows(table);
            return Object.assign(Promise.resolve(rows), {
              for: async () => rows,
            });
          },
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: async (values: unknown) => {
        if (
          table !== telegramPendingActions ||
          typeof values !== "object" ||
          values === null
        )
          throw new Error("unexpected_insert");
        const row = values as PendingRow;
        if (
          state.pending?.sourceUpdateId === row.sourceUpdateId ||
          state.pending?.nonce === row.nonce
        ) {
          throw Object.assign(new Error("duplicate"), { code: "ER_DUP_ENTRY" });
        }
        state.pending = { ...row };
      },
    }),
    update: (table: unknown) => ({
      set: (changes: unknown) => ({
        where: async () => {
          if (
            table !== telegramPendingActions ||
            !state.pending ||
            typeof changes !== "object" ||
            changes === null ||
            state.pending.status !== "pending"
          ) {
            return { rowsAffected: 0 };
          }
          state.pending = {
            ...state.pending,
            ...(changes as Partial<PendingRow>),
          };
          return { rowsAffected: 1 };
        },
      }),
    }),
  } as unknown as Transaction;
}

const proposal = {
  kind: "user.update" as const,
  payload: { userId: "user-1", name: "Ravi" },
};

async function createProposal(
  db: Transaction,
  sourceActor = actor(12345, 123456),
) {
  const created = await createTelegramPendingAction(
    db,
    env,
    sourceActor,
    proposal,
  );
  if (!created) throw new Error("proposal_not_created");
  return {
    actor: sourceActor,
    expected: {
      ...proposal,
      nonce: created.nonce,
    } satisfies TelegramPendingActionExpectation,
    created,
  };
}

describe("Telegram pending actions", () => {
  test("the developer and group members can create proposals", async () => {
    const state: MockState = { pending: null };
    const db = mockDb(state);
    const result = await createTelegramPendingAction(
      db,
      env,
      actor(12345, 333334),
      proposal,
    );
    expect(result?.payload).toEqual(proposal.payload);
    state.pending = null;
    await expect(
      createTelegramPendingAction(db, env, actor(54321, 333335), proposal),
    ).resolves.toMatchObject({ kind: proposal.kind });
    // A group that is no longer configured has no say.
    await expect(
      createTelegramPendingAction(
        db,
        { ...env, TELEGRAM_GROUP_ID: undefined },
        actor(54321, 333336),
        proposal,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  test("stores a bounded exact proposal and deduplicates its source update ID", async () => {
    const state: MockState = { pending: null };
    const db = mockDb(state);
    const startedAt = Date.now();
    const first = await createProposal(db);
    expect(first.created.nonce).toMatch(/^[0-9a-f-]{36}$/i);
    expect(Date.parse(first.created.expiresAt)).toBeGreaterThanOrEqual(
      startedAt + 5 * 60_000,
    );
    expect(Date.parse(first.created.expiresAt)).toBeLessThanOrEqual(
      Date.now() + 5 * 60_000,
    );
    await expect(
      createTelegramPendingAction(db, env, first.actor, proposal),
    ).resolves.toBeNull();
    expect(state.pending?.sourceUpdateId).toBe("123456");
    expect(state.pending?.chatId).toBe("12345");
    expect(state.pending?.payloadJson).toBe(
      '{"name":"Ravi","userId":"user-1"}',
    );
  });

  test("rejects expired, wrong actor, changed payload, and replay", async () => {
    const state: MockState = { pending: null };
    const db = mockDb(state);
    const first = await createProposal(db);
    const otherActor = actor(54321, 222222);

    await expect(
      cancelTelegramPendingAction(db, env, otherActor, first.expected),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      cancelTelegramPendingAction(db, env, first.actor, {
        ...first.expected,
        payload: { userId: "user-1", name: "Changed" },
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);

    if (!state.pending) throw new Error("proposal_missing");
    const savedExpiry = state.pending.expiresAt;
    state.pending.expiresAt = new Date(Date.now() - 1).toISOString();
    await expect(
      cancelTelegramPendingAction(db, env, first.actor, first.expected),
    ).rejects.toBeInstanceOf(AuthorizationError);
    state.pending.expiresAt = savedExpiry;

    const consumed = await consumeTelegramPendingAction(
      db as unknown as Transaction,
      env,
      first.actor,
      first.expected,
    );
    expect(consumed).toMatchObject({
      kind: proposal.kind,
      payload: proposal.payload,
    });
    expect(state.pending.status).toBe("consumed");
    await expect(
      consumeTelegramPendingAction(
        db as unknown as Transaction,
        env,
        first.actor,
        first.expected,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  test("cancel is single-use and cannot be consumed afterward", async () => {
    const state: MockState = { pending: null };
    const db = mockDb(state);
    const first = await createProposal(db);
    await cancelTelegramPendingAction(
      db as unknown as Transaction,
      env,
      first.actor,
      first.expected,
    );
    expect(state.pending?.status).toBe("cancelled");
    await expect(
      cancelTelegramPendingAction(
        db as unknown as Transaction,
        env,
        first.actor,
        first.expected,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      consumeTelegramPendingAction(
        db as unknown as Transaction,
        env,
        first.actor,
        first.expected,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  test("domain failure rolls back consumption when the caller's transaction aborts", async () => {
    const state: MockState = { pending: null };
    const db = mockDb(state);
    const first = await createProposal(db);
    const original = state.pending ? { ...state.pending } : null;

    await expect(
      (async () => {
        try {
          await consumeTelegramPendingAction(
            db as unknown as Transaction,
            env,
            first.actor,
            first.expected,
          );
          throw new Error("domain_mutation_failed");
        } catch (error) {
          state.pending = original;
          throw error;
        }
      })(),
    ).rejects.toThrow("domain_mutation_failed");
    expect(state.pending?.status).toBe("pending");
  });

  test("refuses oversized payloads and OTP/credential-shaped fields", async () => {
    const state: MockState = { pending: null };
    const db = mockDb(state);
    const proposer = actor(12345, 333333);
    await expect(
      createTelegramPendingAction(db, env, proposer, {
        kind: "user.update",
        payload: { description: "x".repeat(8_200) },
      }),
    ).rejects.toThrow("invalid_telegram_action");
    await expect(
      createTelegramPendingAction(db, env, proposer, {
        kind: "user.reset",
        payload: { otpCode: "123456" },
      }),
    ).rejects.toThrow("invalid_telegram_action");
  });
});
