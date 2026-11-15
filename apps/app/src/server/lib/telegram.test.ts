import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  answerTelegram,
  answerTelegramCallback,
  editTelegramMessage,
  sendOwnerMessage,
  sendPrivateGroupMessage,
  sendTelegramMessage,
} from "./telegram";

afterEach(() => mock.restore());
describe("private Telegram group delivery", () => {
  test("uses only the configured group; does not infer a user recipient", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true }),
    );
    expect(
      await sendPrivateGroupMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_GROUP_ID: "-10012345678" },
        "Staff sign-in: test message",
      ),
    ).toBe(true);
    expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toEqual({
      chat_id: "-10012345678",
      text: "Staff sign-in: test message",
      link_preview_options: { is_disabled: true },
    });
    expect(send.mock.calls[0]?.[1]?.redirect).toBe("error");
  });
  test("missing or invalid group configuration never sends", async () => {
    const send = spyOn(globalThis, "fetch");
    expect(
      await sendPrivateGroupMessage(
        { TELEGRAM_BOT_TOKEN: "test-token" },
        "test",
      ),
    ).toBe(false);
    expect(
      await sendPrivateGroupMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_GROUP_ID: "123" },
        "test",
      ),
    ).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  test("provider failure cannot leak the delivery message or bot credential into diagnostics", async () => {
    spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("test-token and private-message"),
    );
    const logs = spyOn(console, "error").mockImplementation(() => undefined);
    expect(
      await sendPrivateGroupMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_GROUP_ID: "-100123" },
        "private-message",
      ),
    ).toBe(false);
    expect(logs.mock.calls).toEqual([["telegram_staff_delivery_failed"]]);
  });
});

describe("Telegram inline-button transport", () => {
  const env = { TELEGRAM_BOT_TOKEN: "test-token" };

  test("sends a plain-text message with an inline keyboard and returns its ID", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 42 } }),
    );
    const timeout = spyOn(AbortSignal, "timeout");
    const keyboard = [[{ text: "Confirm", callback_data: "confirm:42" }]];

    expect(
      await sendTelegramMessage(env, -100123, "Confirm this request", keyboard),
    ).toEqual({ messageId: 42 });

    const [url, init] = send.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.telegram.org/bottest-token/sendMessage",
    );
    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({
      chat_id: -100123,
      text: "Confirm this request",
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: keyboard },
    });
    expect(String(init?.body)).not.toContain("parse_mode");
  });

  test("keeps the existing owner and command reply wrappers working", async () => {
    const send = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }));

    expect(
      await sendOwnerMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_ADMIN_ID: "12345" },
        "Owner notice",
      ),
    ).toBe(true);
    expect(await answerTelegram("test-token", 12345, "Command reply")).toBe(
      undefined,
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(String(send.mock.calls[0]?.[0])).toBe(
      "https://api.telegram.org/bottest-token/sendMessage",
    );
    expect(JSON.parse(String(send.mock.calls[1]?.[1]?.body))).toMatchObject({
      chat_id: 12345,
      text: "Command reply",
      link_preview_options: { is_disabled: true },
    });
  });

  test("edits a message using Telegram's edit result format", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 42 } }),
    );

    expect(
      await editTelegramMessage(env, -100123, 42, "Request confirmed", []),
    ).toBe(true);

    const [url, init] = send.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.telegram.org/bottest-token/editMessageText",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      chat_id: -100123,
      message_id: 42,
      text: "Request confirmed",
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [] },
    });
  });

  test("accepts Telegram's boolean edit result and answers callback queries", async () => {
    const send = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ ok: true, result: true }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: true }));

    expect(await editTelegramMessage(env, "@owner_chat", 7, "Done")).toBe(true);
    expect(await answerTelegramCallback(env, "callback-1", "Done")).toBe(true);

    const [callbackUrl, callbackInit] = send.mock.calls[1] ?? [];
    expect(String(callbackUrl)).toBe(
      "https://api.telegram.org/bottest-token/answerCallbackQuery",
    );
    expect(JSON.parse(String(callbackInit?.body))).toEqual({
      callback_query_id: "callback-1",
      text: "Done",
    });
  });

  test("rejects malformed IDs, oversized text, and keyboards outside the app budget", async () => {
    const send = spyOn(globalThis, "fetch");
    const button = { text: "OK", callback_data: "ok" };
    const tooManyRows = Array.from({ length: 21 }, () => [button]);
    const tooManyInRow = [Array.from({ length: 9 }, () => button)];
    const tooManyButtons = Array.from({ length: 13 }, () =>
      Array.from({ length: 8 }, () => button),
    );
    const callbackOver64Utf8Bytes = "😀".repeat(17);

    expect(await sendTelegramMessage(env, 0, "text")).toBeNull();
    expect(await sendTelegramMessage(env, 1, "x".repeat(4097))).toBeNull();
    expect(await sendTelegramMessage(env, 1, "text", tooManyRows)).toBeNull();
    expect(await sendTelegramMessage(env, 1, "text", tooManyInRow)).toBeNull();
    expect(
      await sendTelegramMessage(env, 1, "text", tooManyButtons),
    ).toBeNull();
    expect(
      await sendTelegramMessage(env, 1, "text", [
        [{ text: "OK", callback_data: callbackOver64Utf8Bytes }],
      ]),
    ).toBeNull();
    expect(await editTelegramMessage(env, 1, 2_147_483_648, "x")).toBe(false);
    expect(await answerTelegramCallback(env, "", "x")).toBe(false);
    expect(await answerTelegramCallback(env, "callback", "x".repeat(201))).toBe(
      false,
    );
    expect(await answerTelegramCallback(env, "x".repeat(257))).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  test("accepts the maximum keyboard row and button limits", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 1 } }),
    );
    const keyboard = Array.from({ length: 20 }, () =>
      Array.from({ length: 5 }, () => ({
        text: "😀".repeat(32),
        callback_data: "😀".repeat(16),
      })),
    );

    expect(await sendTelegramMessage(env, 1, "text", keyboard)).toEqual({
      messageId: 1,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("returns sanitized failures for malformed and oversized provider JSON", async () => {
    const send = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("not-json"))
      .mockResolvedValueOnce(
        new Response(
          `{"ok":true,"result":${JSON.stringify("x".repeat(17_000))}}`,
        ),
      )
      .mockResolvedValueOnce(Response.json({ ok: true, result: "not-true" }));

    expect(await sendTelegramMessage(env, 1, "secret message")).toBeNull();
    expect(await editTelegramMessage(env, 1, 1, "secret message")).toBe(false);
    expect(await answerTelegramCallback(env, "private-callback")).toBe(false);
  });

  test("timeout and provider failures do not log secrets or provider error bodies", async () => {
    const secretText = "private-message-and-otp";
    const logs = spyOn(console, "error").mockImplementation(() => undefined);
    const send = spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce(
        Response.json({
          ok: false,
          description: `provider body ${secretText} test-token`,
        }),
      )
      .mockRejectedValueOnce(new Error(`test-token ${secretText}`));

    expect(await sendTelegramMessage(env, 1, secretText)).toBeNull();
    expect(await editTelegramMessage(env, 1, 1, secretText)).toBe(false);
    expect(await answerTelegramCallback(env, secretText)).toBe(false);
    expect(logs).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(3);
  });
});
