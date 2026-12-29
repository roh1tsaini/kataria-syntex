import { describe, expect, test } from "bun:test";
import { AuthorizationError } from "./errors";
import {
  assertVerifiedTelegramActor,
  createTelegramActor,
  telegramTrust,
  validTelegramWebhookSecret,
  type TelegramActorMetadata,
  type TelegramAuthorityEnvironment,
} from "./telegram-authority";

const env: TelegramAuthorityEnvironment = {
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_GROUP_ID: "-1001234567890",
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
    source: "message",
    messageTimestamp: Math.floor(now / 1000),
    ...changes,
  };
}

const inGroup = { chatId: -1001234567890, chatType: "supergroup" };

function makeActor(changes: Partial<TelegramActorMetadata> = {}) {
  const now = Date.now();
  const actor = createTelegramActor(
    env,
    env.TELEGRAM_WEBHOOK_SECRET,
    metadata(now, changes),
    now,
  );
  if (!actor) throw new Error("actor_factory_failed");
  return actor;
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

  test("requires the timing-safe webhook secret, a trusted chat and a fresh typed message", () => {
    const now = 1_800_000_000_000;
    const refused = (
      changes: Partial<TelegramActorMetadata>,
      secret = env.TELEGRAM_WEBHOOK_SECRET,
    ) =>
      expect(
        createTelegramActor(env, secret, metadata(now, changes), now),
      ).toBeNull();
    refused({}, "wrong-secret");
    // Another group, and the configured id sent as something else.
    refused({ chatId: -1009999999999, chatType: "supergroup" });
    refused({ chatId: -1001234567890, chatType: "channel" });
    // A private chat that is not the sender's own, or not the developer's.
    refused({ chatId: 99999 });
    refused({ actorId: 67890, chatId: 67890 });
    refused({ actorId: 67890 });
    refused({ messageTimestamp: (now - 301_000) / 1000 });
    refused({ messageTimestamp: now / 1000 + 1 });
    refused({ actorId: Number.MAX_SAFE_INTEGER + 1 });
  });

  test("treats button taps on old menus as fresh when they arrive", () => {
    const now = 1_800_000_000_000;
    const weekAgo = Math.floor(now / 1000) - 7 * 86_400;
    const actor = createTelegramActor(
      env,
      env.TELEGRAM_WEBHOOK_SECRET,
      metadata(now, { source: "callback", messageTimestamp: weekAgo }),
      now,
    );
    expect(actor).not.toBeNull();
    expect(actor?.source).toBe("callback");
    expect(() => assertVerifiedTelegramActor(actor!, now)).not.toThrow();
    // A cached callback actor still expires 5 minutes after arrival.
    expect(() => assertVerifiedTelegramActor(actor!, now + 301_000)).toThrow(
      AuthorizationError,
    );
  });

  test("the developer's own chat and the group carry different trust", () => {
    const now = 1_800_000_000_000;
    const developer = createTelegramActor(
      env,
      env.TELEGRAM_WEBHOOK_SECRET,
      metadata(now, { firstName: "Rohit" }),
      now,
    );
    expect(developer).toMatchObject({
      actorId: "12345",
      chatId: "12345",
      firstName: "Rohit",
      trust: "developer",
    });
    // Anyone in the group, the developer too, has group trust there.
    for (const actorId of [67890, 12345]) {
      const member = createTelegramActor(
        env,
        env.TELEGRAM_WEBHOOK_SECRET,
        metadata(now, { ...inGroup, actorId, firstName: "Meena\nX" }),
        now,
      );
      expect(member).toMatchObject({
        chatId: "-1001234567890",
        firstName: "Meena X",
        trust: "group",
      });
    }
  });

  test("accepts the five-minute boundary for typed messages", () => {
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

describe("Telegram authority rechecks", () => {
  test("follows the current configuration", () => {
    const developer = makeActor();
    const member = makeActor({ ...inGroup, actorId: 67890 });
    expect(telegramTrust(env, developer)).toBe("developer");
    expect(telegramTrust(env, member)).toBe("group");
    for (const [actor, changed] of [
      [developer, { ...env, TELEGRAM_ADMIN_ID: "54321" }],
      [developer, { ...env, TELEGRAM_ADMIN_ID: undefined }],
      [member, { ...env, TELEGRAM_GROUP_ID: "-100555" }],
      [member, { ...env, TELEGRAM_GROUP_ID: undefined }],
    ] as const)
      expect(() => telegramTrust(changed, actor)).toThrow(AuthorizationError);
  });

  test("rejects forged actors", () => {
    expect(() => telegramTrust(env, { ...makeActor() })).toThrow(
      AuthorizationError,
    );
  });
});
