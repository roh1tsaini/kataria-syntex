import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  answerTelegramCallback,
  editTelegramMessage,
  sendDeveloperMessage,
  sendGroupMessage,
  sendTelegramMessage,
} from "./telegram";
import { tg, tgChunks, tgJoin } from "./telegram-html";
import { deliver, type Notice } from "./delivery/index";
import type { Env } from "../env";

afterEach(() => mock.restore());

const sentBody = (send: ReturnType<typeof spyOn>, index = 0) =>
  JSON.parse(String((send.mock.calls[index]?.[1] as RequestInit).body)) as {
    chat_id: string;
    text: string;
    reply_markup?: Record<string, unknown>;
  };

describe("private Telegram group delivery", () => {
  test("uses only the configured group; does not infer a user recipient", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true }),
    );
    expect(
      await sendGroupMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_GROUP_ID: "-10012345678" },
        tg`Staff sign-in: test message`,
      ),
    ).toBe(true);
    expect(sentBody(send)).toEqual({
      chat_id: "-10012345678",
      text: "Staff sign-in: test message",
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    } as never);
    expect(send.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });
  test("missing or invalid group configuration never sends", async () => {
    const send = spyOn(globalThis, "fetch");
    expect(
      await sendGroupMessage({ TELEGRAM_BOT_TOKEN: "test-token" }, tg`test`),
    ).toBe(false);
    expect(
      await sendGroupMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_GROUP_ID: "123" },
        tg`test`,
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
      await sendGroupMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_GROUP_ID: "-100123" },
        tg`private-message`,
      ),
    ).toBe(false);
    expect(logs.mock.calls).toEqual([
      ["telegram_group_delivery_failed", "telegram_network_error"],
    ]);
  });
});

describe("sign-in notice routing", () => {
  const env = {
    TELEGRAM_BOT_TOKEN: "test-token",
    TELEGRAM_ADMIN_ID: "12345",
    TELEGRAM_GROUP_ID: "-10012345678",
  } as Env;
  const notice = (role: "developer" | "admin" | "staff"): Notice => ({
    kind: "sign-in-code",
    person: {
      id: "00000000-0000-4000-8000-000000000051",
      name: "Ravi",
      role,
      phone: "+919876543210",
    },
    code: "K7MP4XRT",
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
    deviceLabel: "Office <browser>\nCode: 0000",
  });

  test.each(["admin", "staff"] as const)(
    "sends a %s code to the group, tap to copy",
    async (role) => {
      const send = spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({ ok: true }),
      );
      expect(await deliver(env, notice(role))).toBe(true);
      expect(sentBody(send).chat_id).toBe("-10012345678");
      const { text } = sentBody(send);
      expect(text).toContain("<code>K7MP-4XRT</code>");
      expect(text).toContain("Person: Ravi");
      expect(text).toContain("Expires:");
      expect(text).toContain("IST");
      expect(text).toContain("saved number:</i> +91 98765 43210");
      // A device label cannot add markup or lines of its own.
      expect(text).toContain(
        "Device: <code>Office &lt;browser&gt; Code: 0000</code>",
      );
    },
  );

  test("uses the private chat while no group is set", async () => {
    const send = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    for (const group of [undefined, "not-a-group"])
      expect(
        await deliver({ ...env, TELEGRAM_GROUP_ID: group }, notice("staff")),
      ).toBe(true);
    expect(sentBody(send, 0).chat_id).toBe("12345");
    expect(sentBody(send, 1).chat_id).toBe("12345");
  });

  test("new-device and code-limit notices link buttons instead of typed commands", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true }),
    );
    const staff = notice("staff").person;
    const developer = notice("developer").person;
    await deliver(env, {
      kind: "new-device",
      person: staff,
      deviceLabel: "Phone",
      method: "code",
    });
    expect(sentBody(send, 0).text).not.toContain("/users");
    expect(sentBody(send, 0).reply_markup).toMatchObject({
      inline_keyboard: [[{ text: "👤 Open person" }]],
    });
    await deliver(env, {
      kind: "new-device",
      person: developer,
      deviceLabel: "Laptop",
      method: "QR",
    });
    expect(sentBody(send, 1).chat_id).toBe("12345");
    expect(sentBody(send, 1).text).not.toContain("/devices");
    expect(sentBody(send, 1).reply_markup).toMatchObject({
      inline_keyboard: [[{ text: "📱 Devices" }]],
    });
    await deliver(env, { kind: "code-limit", person: staff });
    expect(sentBody(send, 2).text).not.toContain("/code");
    expect(sentBody(send, 2).reply_markup).toMatchObject({
      inline_keyboard: [[{ text: "🔑 Give sign-in code" }]],
    });
  });

  test("never lets developer codes or alerts reach the group, even on failure", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("down", { status: 503 }),
    );
    spyOn(console, "error").mockImplementation(() => undefined);
    const person = notice("developer").person;
    for (const item of [
      notice("developer"),
      { kind: "code-limit", person } as const,
      {
        kind: "new-device",
        person,
        deviceLabel: "PC",
        method: "QR",
      } as const,
      {
        kind: "setup-code",
        person,
        code: "K7MP4XRT",
        expiresAt: new Date().toISOString(),
      } as const,
    ])
      expect(await deliver(env, item)).toBe(false);
    expect(send).toHaveBeenCalledTimes(4);
    for (let index = 0; index < 4; index++)
      expect(sentBody(send, index).chat_id).toBe("12345");
  });

  test("a delivery problem never throws", async () => {
    spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    spyOn(console, "error").mockImplementation(() => undefined);
    await expect(deliver(env, notice("staff"))).resolves.toBe(false);
    await expect(deliver({} as Env, notice("staff"))).resolves.toBe(false);
  });
});

describe("Telegram HTML", () => {
  test("escapes inserted values and keeps nested markup", () => {
    const inner = tg`<b>${"a<b>&c"}</b>`;
    expect(tg`${inner} ${"\u202eevil\r\nx"}`.html).toBe(
      "<b>a&lt;b&gt;&amp;c</b>  evil x",
    );
  });
  test("splits long messages between lines only", () => {
    const line = tg`<b>${"x".repeat(100)}</b>`;
    const chunks = tgChunks(
      tgJoin(Array.from({ length: 80 }, () => line)),
      3500,
    );
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.html.length).toBeLessThanOrEqual(3500);
      expect(chunk.html.startsWith("<b>")).toBe(true);
      expect(chunk.html.endsWith("</b>")).toBe(true);
    }
  });
});

describe("Telegram inline-button transport", () => {
  const env = { TELEGRAM_BOT_TOKEN: "test-token" };

  test("sends an HTML message with an inline keyboard and returns its ID", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 42 } }),
    );
    const timeout = spyOn(AbortSignal, "timeout");
    const keyboard = [[{ text: "Confirm", callback_data: "confirm:42" }]];

    expect(
      await sendTelegramMessage(
        env,
        -100123,
        tg`Confirm this request`,
        keyboard,
      ),
    ).toEqual({ messageId: 42 });

    const [url, init] = send.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.telegram.org/bottest-token/sendMessage",
    );
    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(init?.redirect).toBe("manual");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({
      chat_id: -100123,
      text: "Confirm this request",
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: keyboard },
    });
  });

  test("sends a message only to the developer's private chat", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({ ok: true }),
    );

    expect(
      await sendDeveloperMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_ADMIN_ID: "12345" },
        tg`Developer notice`,
      ),
    ).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(String(send.mock.calls[0]?.[0])).toBe(
      "https://api.telegram.org/bottest-token/sendMessage",
    );
    expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toMatchObject({
      chat_id: "12345",
      text: "Developer notice",
      link_preview_options: { is_disabled: true },
    });
  });

  test("developer delivery refuses a group-shaped admin id and invalid configuration", async () => {
    const send = spyOn(globalThis, "fetch");
    const logs = spyOn(console, "error").mockImplementation(() => undefined);
    // A negative (group) id can never receive developer codes.
    expect(
      await sendDeveloperMessage(
        { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_ADMIN_ID: "-100123" },
        tg`Developer notice`,
      ),
    ).toBe(false);
    expect(
      await sendDeveloperMessage(
        { TELEGRAM_BOT_TOKEN: "test-token" },
        tg`Developer notice`,
      ),
    ).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(logs).toHaveBeenCalled();
  });

  test("edits a message using Telegram's edit result format", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 42 } }),
    );

    expect(
      await editTelegramMessage(env, -100123, 42, tg`Request confirmed`, []),
    ).toBe(true);

    const [url, init] = send.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://api.telegram.org/bottest-token/editMessageText",
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      chat_id: -100123,
      message_id: 42,
      text: "Request confirmed",
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: [] },
    });
  });

  test("treats Telegram's message is not modified error as success", async () => {
    spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(
        {
          ok: false,
          error_code: 400,
          description: "Bad Request: message is not modified",
        },
        { status: 400 },
      ),
    );
    expect(await editTelegramMessage(env, 123, 42, tg`Same text`, [])).toBe(
      true,
    );
  });

  test("serializes force_reply, reply_keyboard and remove_keyboard", async () => {
    const send = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ ok: true, result: { message_id: 5 } }),
    );
    await sendTelegramMessage(env, -100123, tg`Name?`, {
      type: "force_reply",
      selective: true,
      placeholder: "Ravi Kumar",
    });
    expect(sentBody(send, 0).reply_markup).toEqual({
      force_reply: true,
      selective: true,
      input_field_placeholder: "Ravi Kumar",
    });
    await sendTelegramMessage(env, 123, tg`Phone?`, {
      type: "reply_keyboard",
      keyboard: [[{ text: "Share my mobile number", request_contact: true }]],
      oneTime: true,
    });
    expect(sentBody(send, 1).reply_markup).toEqual({
      keyboard: [[{ text: "Share my mobile number", request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    });
    await sendTelegramMessage(env, 123, tg`Done`, {
      type: "remove_keyboard",
    });
    expect(sentBody(send, 2).reply_markup).toEqual({
      remove_keyboard: true,
    });
  });

  test("accepts Telegram's boolean edit result and answers callback queries", async () => {
    const send = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ ok: true, result: true }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: true }));

    expect(await editTelegramMessage(env, "@owner_chat", 7, tg`Done`)).toBe(
      true,
    );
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

    expect(await sendTelegramMessage(env, 0, tg`text`)).toBeNull();
    expect(
      await sendTelegramMessage(env, 1, tg`${"x".repeat(4097)}`),
    ).toBeNull();
    expect(await sendTelegramMessage(env, 1, tg`text`, tooManyRows)).toBeNull();
    expect(
      await sendTelegramMessage(env, 1, tg`text`, tooManyInRow),
    ).toBeNull();
    expect(
      await sendTelegramMessage(env, 1, tg`text`, tooManyButtons),
    ).toBeNull();
    expect(
      await sendTelegramMessage(env, 1, tg`text`, [
        [{ text: "OK", callback_data: callbackOver64Utf8Bytes }],
      ]),
    ).toBeNull();
    expect(await editTelegramMessage(env, 1, 2_147_483_648, tg`x`)).toBe(false);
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

    expect(await sendTelegramMessage(env, 1, tg`text`, keyboard)).toEqual({
      messageId: 1,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("returns sanitized failures for malformed and oversized provider JSON", async () => {
    spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("not-json"))
      .mockResolvedValueOnce(
        new Response(
          `{"ok":true,"result":${JSON.stringify("x".repeat(17_000))}}`,
        ),
      )
      .mockResolvedValueOnce(Response.json({ ok: true, result: "not-true" }));

    expect(await sendTelegramMessage(env, 1, tg`secret message`)).toBeNull();
    expect(await editTelegramMessage(env, 1, 1, tg`secret message`)).toBe(
      false,
    );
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

    expect(await sendTelegramMessage(env, 1, tg`${secretText}`)).toBeNull();
    expect(await editTelegramMessage(env, 1, 1, tg`${secretText}`)).toBe(false);
    expect(await answerTelegramCallback(env, secretText)).toBe(false);
    expect(logs).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(3);
  });
});
