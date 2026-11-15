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
      parseTelegramCommand(
        "/ADD_STAFF@kataria_bot Ravi | ravi | +919876543210 | - | Packing",
      ),
    ).toEqual({
      name: "add_staff",
      argument: "Ravi | ravi | +919876543210 | - | Packing",
    });
    expect(parseTelegramCommand("Please create a user")).toBeNull();
    expect(parseTelegramCommand("/send_stock 100kg")).toBeNull();
    expect(parseTelegramCommand("/help; /recover")).toBeNull();
  });
  test("preserves pipe characters and backslashes in entered names", () => {
    expect(
      telegramFields("Ravi \\| Kumar | ravi | +919876543210 | - | Team\\\\Two"),
    ).toEqual(["Ravi | Kumar", "ravi", "+919876543210", "-", "Team\\Two"]);
  });
  test("compact callback IDs round-trip canonically and reject malformed data", () => {
    const staff = "00000000-0000-4000-8000-000000000001";
    const role = "ffffffff-ffff-4fff-bfff-ffffffffffff";
    const callback = `a:${telegramCompactId(staff)}:${telegramCompactId(role)}`;
    expect(new TextEncoder().encode(callback).byteLength).toBeLessThanOrEqual(
      64,
    );
    expect(telegramExpandId(telegramCompactId(staff))).toBe(staff);
    expect(telegramExpandId(telegramCompactId(role))).toBe(role);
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
