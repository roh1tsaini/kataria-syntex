import { describe, expect, test } from "bun:test";
import {
  parseTelegramCommand,
  telegramButtonLabel,
  telegramCompactActorId,
  telegramCompactId,
  telegramExpandActorId,
  telegramExpandId,
  telegramUpdateSchema,
} from "./telegram-input";

describe("Telegram command input", () => {
  test("accepts only /start, /menu, /setup and /cancel", () => {
    expect(parseTelegramCommand("/start")).toEqual({ name: "start" });
    expect(parseTelegramCommand("/MENU@kataria_bot")).toEqual({ name: "menu" });
    expect(parseTelegramCommand("/setup")).toEqual({ name: "setup" });
    expect(parseTelegramCommand("/cancel")).toEqual({ name: "cancel" });

    // Removed typed commands and ordinary chat text are ignored.
    expect(parseTelegramCommand("/add_user Ravi | 9876543210 | -")).toBeNull();
    expect(parseTelegramCommand("/users")).toBeNull();
    expect(parseTelegramCommand("/help")).toBeNull();
    expect(parseTelegramCommand("/code 9876543210")).toBeNull();
    expect(parseTelegramCommand("/devices 9876543210")).toBeNull();
    expect(parseTelegramCommand("Please create a user")).toBeNull();
    expect(parseTelegramCommand("/send_stock 100kg")).toBeNull();
  });

  test("compact actor IDs round-trip canonically and stay short", () => {
    for (const id of ["12345", "9007199254740991"]) {
      const compact = telegramCompactActorId(id);
      expect(compact.length).toBeLessThanOrEqual(12);
      expect(telegramExpandActorId(compact)).toBe(id);
    }
    expect(telegramExpandActorId("0")).toBeNull();
    expect(telegramExpandActorId("NOTVALID!")).toBeNull();
  });

  test("compact callback IDs round-trip canonically and reject malformed data", () => {
    const user = "00000000-0000-4000-8000-000000000001";
    const device = "ffffffff-ffff-4fff-bfff-ffffffffffff";
    const callback = `revoke:${telegramCompactId(user)}:${telegramCompactId(device)}`;
    expect(new TextEncoder().encode(callback).byteLength).toBeLessThanOrEqual(
      64,
    );
    expect(telegramExpandId(telegramCompactId(user))).toBe(user);
    expect(telegramExpandId(telegramCompactId(device))).toBe(device);
    expect(telegramExpandId("!".repeat(22))).toBeNull();
    expect(telegramExpandId("A".repeat(21) + "B")).toBeNull();
  });

  test("parses contact, reply_to_message.message_id and rejects two update bodies", () => {
    const message = {
      message_id: 10,
      date: 200,
      chat: { id: -1001, type: "supergroup" },
      from: { id: 12345, is_bot: false },
      text: "Ravi",
      reply_to_message: {
        message_id: 9,
        from: { id: 999, is_bot: true },
      },
      contact: { phone_number: "+919876543210", user_id: 12345 },
    };
    const parsed = telegramUpdateSchema.safeParse({ update_id: 1, message });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.message?.reply_to_message?.message_id).toBe(9);
      expect(parsed.data.message?.contact).toEqual({
        phone_number: "+919876543210",
        user_id: 12345,
      });
    }
    expect(
      telegramUpdateSchema.safeParse({
        update_id: 1,
        message,
        callback_query: { id: "callback", from: { id: 12345 }, message },
      }).success,
    ).toBe(false);
    expect(
      telegramUpdateSchema.safeParse({
        update_id: 1,
        message: { ...message, from: { id: Number.MAX_SAFE_INTEGER + 1 } },
      }).success,
    ).toBe(false);
  });

  test("button labels stay bounded without splitting Unicode text", () => {
    const label = telegramButtonLabel("नीला ".repeat(100));
    expect(new TextEncoder().encode(label).byteLength).toBeLessThanOrEqual(100);
    expect(label.endsWith("…")).toBe(true);
    expect(telegramButtonLabel("Ravi\nKumar")).toBe("Ravi Kumar");
  });
});
