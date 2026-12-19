import { describe, expect, test } from "bun:test";
import { telegramAdmins } from "../db/telegram-admin";
import type { Db } from "../lib/db";
import { AuthorizationError } from "./errors";
import {
  authorizeTelegramAdmin,
  createTelegramActor,
  isTelegramPrimaryOwner,
  telegramAdminTargetId,
  validTelegramWebhookSecret,
  type TelegramActorMetadata,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";

const env: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_WEBHOOK_SECRET: "fixed-test-secret".padEnd(32, "x"),
};

function metadata(
  now: number,
  changes: Partial<TelegramActorMetadata> = {},
): TelegramActorMetadata {
  return {
    updateId: 987654321,
    actorId: 12345,
    chatId: 12345,
    chatType: "private",
    messageTimestamp: Math.floor(now / 1000),
    ...changes,
  };
}

function makeActor(actorId: number, now = Date.now()) {
  return createTelegramActor(
    env,
    env.TELEGRAM_WEBHOOK_SECRET,
    metadata(now, { actorId, chatId: actorId }),
    now,
  );
}

function aclDb(enabled: number, forUpdate: () => void = () => undefined): Db {
  return {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => {
            const rows =
              table === telegramAdmins
                ? [{ telegramId: "67890", enabled }]
                : [];
            return Object.assign(Promise.resolve(rows), {
              for: async () => {
                forUpdate();
                return rows;
              },
            });
          },
        }),
      }),
    }),
  } as unknown as Db;
}

describe("Telegram actors", () => {
  test("rejects short or invalid configured webhook secrets even when the header matches", () => {
    for (const secret of ["short", "x".repeat(257), "x".repeat(31) + "!"]) {
      expect(
        validTelegramWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: secret }, secret),
      ).toBe(false);
    }
    expect(validTelegramWebhookSecret(env, env.TELEGRAM_WEBHOOK_SECRET)).toBe(
      true,
    );
    expect(validTelegramWebhookSecret(env, "x".repeat(32))).toBe(false);
  });

  test("requires the timing-safe webhook secret, a private sender-own chat, and a fresh message", () => {
    const now = 1_800_000_000_000;
    const fresh = metadata(now);
    expect(createTelegramActor(env, "wrong-secret", fresh, now)).toBeNull();
    // Group chats grant no command authority: no actor is ever created.
    expect(
      createTelegramActor(
        env,
        env.TELEGRAM_WEBHOOK_SECRET,
        metadata(now, { chatId: -1001234567890, chatType: "supergroup" }),
        now,
      ),
    ).toBeNull();
    expect(
      createTelegramActor(
        env,
        env.TELEGRAM_WEBHOOK_SECRET,
        metadata(now, { chatId: -1001234567890, chatType: "group" }),
        now,
      ),
    ).toBeNull();
    // Private chat but sender id != chat id: rejected.
    expect(
      createTelegramActor(
        env,
        env.TELEGRAM_WEBHOOK_SECRET,
        metadata(now, { chatId: 99999 }),
        now,
      ),
    ).toBeNull();
    expect(
      createTelegramActor(
        env,
        env.TELEGRAM_WEBHOOK_SECRET,
        metadata(now, { messageTimestamp: (now - 301_000) / 1000 }),
        now,
      ),
    ).toBeNull();
    expect(
      createTelegramActor(
        env,
        env.TELEGRAM_WEBHOOK_SECRET,
        metadata(now, { messageTimestamp: now / 1000 + 1 }),
        now,
      ),
    ).toBeNull();
    expect(
      createTelegramActor(
        env,
        env.TELEGRAM_WEBHOOK_SECRET,
        metadata(now, { actorId: Number.MAX_SAFE_INTEGER + 1 }),
        now,
      ),
    ).toBeNull();
  });

  test("a valid private-chat update from the sender's own chat creates an actor", () => {
    const now = 1_800_000_000_000;
    const actor = createTelegramActor(
      env,
      env.TELEGRAM_WEBHOOK_SECRET,
      metadata(now),
      now,
    );
    expect(actor).not.toBeNull();
    expect(actor?.actorId).toBe("12345");
    expect(actor?.chatId).toBe("12345");
  });

  test("accepts the five-minute boundary and requires the original callback message timestamp", () => {
    const now = 1_800_000_000_000;
    const actor = createTelegramActor(
      env,
      env.TELEGRAM_WEBHOOK_SECRET,
      metadata(now, { messageTimestamp: (now - 300_000) / 1000 }),
      now,
    );
    expect(actor).not.toBeNull();
    expect(actor?.updateId).toBe("987654321");
  });
});

describe("Telegram admin authority", () => {
  test("primary owner is implicit and independent of allowlist rows", async () => {
    const owner = makeActor(12345);
    expect(owner).not.toBeNull();
    if (!owner) throw new Error("actor_factory_failed");
    await expect(
      authorizeTelegramAdmin(aclDb(0), env, owner),
    ).resolves.toMatchObject({ actorId: "12345", primaryOwner: true });
    expect(isTelegramPrimaryOwner(env, owner)).toBe(true);
  });

  test("only enabled numeric-ID admins are authorized, with optional row locking", async () => {
    const actor = makeActor(67890);
    expect(actor).not.toBeNull();
    if (!actor) throw new Error("actor_factory_failed");
    let locked = false;
    await expect(
      authorizeTelegramAdmin(
        aclDb(1, () => (locked = true)),
        env,
        actor,
        {
          lock: true,
        },
      ),
    ).resolves.toMatchObject({ actorId: "67890", primaryOwner: false });
    expect(locked).toBe(true);
    await expect(
      authorizeTelegramAdmin(aclDb(0), env, actor),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  test("rejects forged actors and prevents owner ACL add/remove targets", async () => {
    const actor = makeActor(12345);
    expect(actor).not.toBeNull();
    if (!actor) throw new Error("actor_factory_failed");
    await expect(
      authorizeTelegramAdmin(aclDb(1), env, { ...actor }),
    ).rejects.toBeInstanceOf(AuthorizationError);
    expect(telegramAdminTargetId(env, "67890")).toBe("67890");
    expect(() => telegramAdminTargetId(env, 12345)).toThrow(AuthorizationError);
  });
});
