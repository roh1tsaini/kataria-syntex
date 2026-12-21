import { describe, expect, test } from "bun:test";
import {
  parseTelegramCommand,
  telegramButtonLabel,
  telegramCompactId,
  telegramExpandId,
  telegramFields,
  telegramUpdateSchema,
} from "./telegram-input";

describe("Telegram command input", () => {
  test("accepts explicit supported commands without interpreting ordinary group text", () => {
    expect(
      parseTelegramCommand("/ADD_USER@kataria_bot Ravi | +919876543210 | -"),
    ).toEqual({
      name: "add_user",
      argument: "Ravi | +919876543210 | -",
    });
    expect(parseTelegramCommand("Please create a user")).toBeNull();
    expect(parseTelegramCommand("/send_stock 100kg")).toBeNull();
    expect(parseTelegramCommand("/help; /recover")).toBeNull();
    expect(parseTelegramCommand("/roles")).toBeNull();
    expect(parseTelegramCommand("/admins")).toBeNull();
  });
  test("preserves pipe characters and backslashes in entered names", () => {
    expect(
      telegramFields("Ravi \\| Kumar | +919876543210 | Team\\\\Two"),
    ).toEqual(["Ravi | Kumar", "+919876543210", "Team\\Two"]);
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
  test("parses human message/callback identity and does not accept two update bodies", () => {
    const message = {
      message_id: 1,
      date: 200,
      chat: { id: -1001, type: "supergroup" },
      from: { id: 12345, is_bot: false },
      text: "/help",
    };
    expect(
      telegramUpdateSchema.safeParse({ update_id: 1, message }).success,
    ).toBe(true);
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
