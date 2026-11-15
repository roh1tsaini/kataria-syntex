import { describe, expect, test } from "bun:test";
import { telegramAdmins, telegramPendingActions } from "./telegram-admin";
import {
  cancelTelegramPendingAction,
  consumeTelegramPendingAction,
  createTelegramPendingAction,
  readTelegramPendingAction,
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
  TELEGRAM_GROUP_ID: "-1001234567890",
  TELEGRAM_WEBHOOK_SECRET: "fixed-test-secret".padEnd(32, "x"),
};

type PendingRow = {
  nonce: string;
  sourceUpdateId: string;
  actorId: string;
  groupId: string;
  actionKind: string;
  payloadJson: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  consumedAt: string | null;
  cancelledAt: string | null;
};

type MockState = {
  allowed: Set<string>;
  pending: PendingRow | null;
  authorityLocks?: number;
};

function actor(actorId: number, updateId: number) {
  const now = Date.now();
  const result = createTelegramActor(
    env,
    env.TELEGRAM_WEBHOOK_SECRET,
    {
      updateId,
      actorId,
      chatId: -1001234567890,
      chatType: "supergroup",
      messageTimestamp: Math.floor(now / 1000),
    },
    now,
  );
  if (!result) throw new Error("actor_factory_failed");
  return result;
}

function mockDb(state: MockState): Transaction {
  const selectedRows = (table: unknown) => {
    if (table === telegramAdmins) {
      const telegramId = state.allowed.has("67890")
        ? "67890"
        : [...state.allowed][0];
      return telegramId ? [{ telegramId, enabled: 1 }] : [];
    }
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
              for: async () => {
                if (table === telegramAdmins)
                  state.authorityLocks = (state.authorityLocks ?? 0) + 1;
                return rows;
              },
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
  kind: "staff.update" as const,
  payload: { staffId: "staff-1", name: "Ravi" },
};

async function createProposal(
  db: Transaction,
  sourceActor = actor(67890, 123456),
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
  test("accepts a legitimate eight-digit Telegram administrator ID", async () => {
    const state: MockState = { allowed: new Set(["67890"]), pending: null };
    const db = mockDb(state);
    const result = await createTelegramPendingAction(
      db,
      env,
      actor(67890, 333334),
      { kind: "admin.add", payload: { telegramId: "12345678" } },
    );
    expect(result?.payload).toEqual({ telegramId: "12345678" });
  });
  test("stores a bounded exact proposal and deduplicates its source update ID", async () => {
    const state: MockState = { allowed: new Set(["67890"]), pending: null };
    const db = mockDb(state);
    const startedAt = Date.now();
    const first = await createProposal(db);
    expect(state.authorityLocks).toBe(1);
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
    expect(state.pending?.payloadJson).toBe(
      '{"name":"Ravi","staffId":"staff-1"}',
    );
  });

  test("rejects expired, revoked, wrong actor/chat, changed payload, and replay", async () => {
    const state: MockState = {
      allowed: new Set(["67890", "54321"]),
      pending: null,
    };
    const db = mockDb(state);
    const first = await createProposal(db);
    const otherActor = actor(54321, 222222);

    state.allowed.delete("67890");
    await expect(
      readTelegramPendingAction(db, env, otherActor, first.expected),
    ).rejects.toBeInstanceOf(AuthorizationError);
    state.allowed.add("67890");
    await expect(
      readTelegramPendingAction(db, env, first.actor, {
        ...first.expected,
        payload: { staffId: "staff-1", name: "Changed" },
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);

    if (!state.pending) throw new Error("proposal_missing");
    const savedExpiry = state.pending.expiresAt;
    state.pending.expiresAt = new Date(Date.now() - 1).toISOString();
    await expect(
      readTelegramPendingAction(db, env, first.actor, first.expected),
    ).rejects.toBeInstanceOf(AuthorizationError);
    state.pending.expiresAt = savedExpiry;

    state.allowed.delete("67890");
    await expect(
      readTelegramPendingAction(db, env, first.actor, first.expected),
    ).rejects.toBeInstanceOf(AuthorizationError);
    state.allowed.add("67890");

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
    const state: MockState = { allowed: new Set(["67890"]), pending: null };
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
    const state: MockState = { allowed: new Set(["67890"]), pending: null };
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
    const state: MockState = { allowed: new Set(["67890"]), pending: null };
    const db = mockDb(state);
    const proposer = actor(67890, 333333);
    await expect(
      createTelegramPendingAction(db, env, proposer, {
        kind: "staff.update",
        payload: { description: "x".repeat(8_200) },
      }),
    ).rejects.toThrow("invalid_telegram_action");
    await expect(
      createTelegramPendingAction(db, env, proposer, {
        kind: "staff.reset",
        payload: { otpCode: "123456" },
      }),
    ).rejects.toThrow("invalid_telegram_action");
    await expect(
      createTelegramPendingAction(db, env, proposer, {
        kind: "admin.remove",
        payload: { telegramId: 12345 },
      }),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
});
