import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Env } from "../env";
import { telegramCompactId } from "../auth/telegram-input";
import { claimLogin, startLogin } from "../auth/otp-login";
import {
  deviceOf,
  env as baseEnv,
  PEOPLE,
  world,
  type Person,
} from "../auth/test-world";
import { app } from "../index";
import { telegramRoute } from "./telegram";

afterEach(() => mock.restore());

const GROUP = Number(baseEnv.TELEGRAM_GROUP_ID);
let next = 0;

type Button = { text: string; callback_data: string };
type Sent = {
  method: string;
  chat: string;
  text: string;
  messageId: number;
  buttons: Button[];
  replyMarkup?: Record<string, unknown>;
  toastText?: string;
  showAlert?: boolean;
};

/** A fresh database, bot and developer id: budgets are per person and isolate. */
function bot(...people: Person[]) {
  const developer = 20_000 + ++next;
  const member = 30_000 + next;
  const env = { ...baseEnv, TELEGRAM_ADMIN_ID: String(developer) } as Env;
  const t = world(...people);
  const sent: Sent[] = [];
  const state = { telegramDown: false, dbDown: false };
  let providerMessageId = 100;
  spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.telegram.org") {
      if (state.dbDown) return new Response("db down", { status: 503 });
      return t.answer(init?.body);
    }
    const method = url.pathname.split("/").at(-1) ?? "";
    const body = JSON.parse(String(init?.body)) as {
      chat_id?: string | number;
      message_id?: number;
      text?: string;
      parse_mode?: string;
      show_alert?: boolean;
      reply_markup?: {
        inline_keyboard?: Button[][];
        force_reply?: boolean;
        selective?: boolean;
        keyboard?: unknown;
        remove_keyboard?: boolean;
      };
    };
    if (method !== "answerCallbackQuery") expect(body.parse_mode).toBe("HTML");
    const messageId =
      method === "sendMessage" ? ++providerMessageId : (body.message_id ?? 0);
    sent.push({
      method,
      chat: String(body.chat_id ?? ""),
      text: body.text ?? "",
      messageId,
      buttons: body.reply_markup?.inline_keyboard?.flat() ?? [],
      replyMarkup: body.reply_markup as Record<string, unknown> | undefined,
      toastText: method === "answerCallbackQuery" ? body.text : undefined,
      showAlert: method === "answerCallbackQuery" ? body.show_alert : undefined,
    });
    if (state.telegramDown) return new Response("down", { status: 503 });
    return Response.json({
      ok: true,
      result:
        method === "answerCallbackQuery" ? true : { message_id: messageId },
    });
  }) as typeof fetch);
  spyOn(console, "error").mockImplementation(() => undefined);

  let update = next * 10_000;
  const post = async (body: unknown, secret = env.TELEGRAM_WEBHOOK_SECRET) => {
    const response = await telegramRoute.request(
      "http://localhost/webhook",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Bot-Api-Secret-Token": secret ?? "",
        },
        body: JSON.stringify(body),
      },
      env,
    );
    expect(response.status).toBe(200);
  };
  const chatOf = (where: "private" | "group", sender: number) =>
    where === "group"
      ? { id: GROUP, type: "supergroup" }
      : { id: sender, type: "private" };
  const message = (
    text: string,
    options: {
      chat: "private" | "group";
      from?: number;
      name?: string;
      extra?: object;
      date?: number;
      updateId?: number;
      replyToMessageId?: number;
      contact?: { phone_number: string; user_id?: number };
    },
  ) => {
    const from =
      options.from ?? (options.chat === "private" ? developer : member);
    const updateId = options.updateId ?? ++update;
    return {
      update_id: updateId,
      message: {
        message_id: updateId,
        from: { id: from, is_bot: false, first_name: options.name ?? "Meena" },
        chat: chatOf(options.chat, from),
        date: options.date ?? Math.floor(Date.now() / 1000),
        ...(text !== undefined ? { text } : {}),
        ...(options.replyToMessageId
          ? {
              reply_to_message: {
                message_id: options.replyToMessageId,
                from: { id: 999999, is_bot: true },
              },
            }
          : {}),
        ...(options.contact ? { contact: options.contact } : {}),
        ...options.extra,
      },
    };
  };
  const say = (
    text: string,
    chat: "private" | "group",
    options?: {
      from?: number;
      name?: string;
      replyToMessageId?: number;
      updateId?: number;
    },
  ) => post(message(text, { chat, ...options }));
  const press = (
    data: string,
    chat: "private" | "group",
    from = chat === "private" ? developer : member,
    options?: {
      date?: number;
      messageId?: number;
      updateId?: number;
      name?: string;
    },
  ) => {
    const updateId = options?.updateId ?? ++update;
    return post({
      update_id: updateId,
      callback_query: {
        id: `callback-${updateId}`,
        from: { id: from, is_bot: false, first_name: options?.name ?? "Meena" },
        message: {
          message_id: options?.messageId ?? 42,
          chat: chatOf(chat, from),
          date: options?.date ?? Math.floor(Date.now() / 1000),
        },
        data,
      },
    });
  };
  const messages = () =>
    sent.filter((call) => call.method !== "answerCallbackQuery");
  const lastCall = () => messages().at(-1);
  const last = () => lastCall()?.text ?? "";
  const lastQuestion = () =>
    [...messages()]
      .reverse()
      .find((call) => call.replyMarkup?.force_reply === true);
  /** The callback data of the latest button containing this label. */
  const button = (label: string) => {
    for (const call of [...messages()].reverse()) {
      const found = call.buttons.find(
        (item) => item.text === label || item.text.includes(label),
      );
      if (found) return found.callback_data;
    }
    throw new Error(`no button matching ${label}`);
  };
  const confirm = (chat: "private" | "group", from?: number) =>
    press(button("Confirm"), chat, from);
  const toasts = () =>
    sent.filter((call) => call.method === "answerCallbackQuery");
  return {
    t,
    env,
    sent,
    state,
    developer,
    member,
    post,
    message,
    say,
    press,
    messages,
    lastCall,
    last,
    lastQuestion,
    button,
    confirm,
    toasts,
  };
}

const id = (person: Person) => telegramCompactId(PEOPLE[person].id);
const phone = (person: Person) => PEOPLE[person].phone;

describe("who the bot listens to", () => {
  test("the API rejects a forged webhook before reading an oversized body", async () => {
    const fixture = bot();
    const response = await app.request(
      "http://localhost/api/telegram/webhook",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": "1000000",
          "X-Telegram-Bot-Api-Secret-Token": "wrong",
        },
        body: "{}",
      },
      fixture.env,
    );
    expect(response.status).toBe(401);
    expect(fixture.sent).toHaveLength(0);
    expect(fixture.t.queries).toHaveLength(0);
  });

  test("ignores strangers, removed pipe commands, ordinary group talk and stale typed messages", async () => {
    const fixture = bot();
    const stale = Math.floor(Date.now() / 1000) - 301;
    await fixture.say("Lunch at 2?", "group");
    await fixture.say("/users", "group");
    await fixture.say("/add_user Kiran | 9222222222 | -", "group");
    await fixture.say("/start", "private", { from: fixture.member });
    await fixture.say("/start", "private", { from: 99 });
    await fixture.post(
      fixture.message("/menu", {
        chat: "group",
        extra: { chat: { id: -100111, type: "supergroup" } },
      }),
    );
    await fixture.post(
      fixture.message("/menu", {
        chat: "group",
        extra: { from: { id: 5, is_bot: true } },
      }),
    );
    await fixture.post(
      fixture.message("/menu", {
        chat: "private",
        extra: { chat: { id: fixture.developer + 1, type: "private" } },
      }),
    );
    await fixture.post(
      fixture.message("/menu", { chat: "group", date: stale }),
    );
    await fixture.press("menu:users", "private", fixture.member);
    await fixture.post(fixture.message("/menu", { chat: "group" }), "wrong");
    expect(fixture.sent).toHaveLength(0);
    expect(fixture.t.queries).toHaveLength(0);
  });

  test("asks anonymous admins and channels to post as themselves on kept commands", async () => {
    const fixture = bot();
    const anonymous = (text: string) =>
      fixture.post(
        fixture.message(text, {
          chat: "group",
          extra: {
            from: { id: 1087968824, is_bot: true },
            sender_chat: { id: GROUP },
          },
        }),
      );
    await anonymous("Good morning");
    expect(fixture.sent).toHaveLength(0);
    await anonymous("/menu");
    expect(fixture.messages()).toHaveLength(1);
    expect(fixture.last()).toContain("post as yourself");
    expect(fixture.messages()[0].chat).toBe(String(GROUP));
  });

  test("main menu shows big buttons with no command list and answers when TiDB is down", async () => {
    const fixture = bot();
    fixture.state.dbDown = true;
    await fixture.say("/menu", "private");
    expect(fixture.lastCall()?.buttons.map((item) => item.text)).toEqual([
      "👥 People",
      "➕ Add staff",
      "🔑 Who is signing in",
      "🕒 Logs",
      "💚 App health",
    ]);
    expect(fixture.last()).not.toContain("/add_user");
    expect(fixture.last()).not.toContain("/users");
    await fixture.say("/start", "private");
    expect(fixture.last()).toContain("Cannot reach the app database");
    expect(fixture.last()).not.toContain("Set up my account");
    await fixture.press("menu:health", "private");
    expect(fixture.last()).toContain("Cannot be reached right now");
    expect(fixture.last()).toContain("Recent problems");
  });
});

describe("first run setup", () => {
  test("welcomes on empty database, rejects someone else's contact, accepts own contact and removes keyboard", async () => {
    const fixture = bot("developer");
    for (const table of ["sessions", "devices", "users"])
      fixture.t.sqlite.run(`delete from ${table}`);

    await fixture.say("/setup", "group");
    expect(fixture.last()).toContain(
      "only works in the main admin's private chat",
    );

    await fixture.say("/start", "private");
    expect(fixture.last()).toContain("Welcome");
    expect(fixture.lastCall()?.buttons.map((b) => b.text)).toEqual([
      "Set up my account",
    ]);

    await fixture.press(fixture.button("Set up my account"), "private");
    expect(fixture.lastCall()?.replyMarkup).toMatchObject({
      keyboard: [
        [{ text: "Share my mobile number", request_contact: true }],
        [{ text: "Cancel" }],
      ],
    });

    // A shared contact belonging to another Telegram user is refused.
    await fixture.post(
      fixture.message("", {
        chat: "private",
        contact: { phone_number: "+919000000009", user_id: 999999 },
      }),
    );
    expect(fixture.last()).toContain("belongs to someone else");

    // Own shared contact is accepted and clears the reply keyboard.
    await fixture.post(
      fixture.message("", {
        chat: "private",
        contact: {
          phone_number: "+919000000001",
          user_id: fixture.developer,
        },
      }),
    );
    const removedKeyboard = fixture
      .messages()
      .some((call) => call.replyMarkup?.remove_keyboard === true);
    expect(removedKeyboard).toBe(true);
    expect(fixture.last()).toContain("Set up your account with this number?");

    await fixture.confirm("private");
    const codeMsg = fixture
      .messages()
      .find((call) => call.text.includes("Your first sign-in code"));
    expect(codeMsg?.chat).toBe(String(fixture.developer));
    expect(codeMsg?.text).toMatch(/<code>[A-Z2-9]{4}-[A-Z2-9]{4}<\/code>/);
    expect(fixture.last()).toContain("open the app");
    expect(fixture.last()).toContain("+91 90000 00001");
    expect(fixture.last()).toContain("type the code");
    expect(fixture.t.all("select role, status from users")).toEqual([
      { role: "developer", status: "pending" },
    ]);
  });
});

describe("old menus vs expired confirmations", () => {
  test("a week-old menu button still works, while a 6-minute-old Confirm is refused", async () => {
    const fixture = bot();
    const weekAgo = Math.floor(Date.now() / 1000) - 7 * 86_400;
    await fixture.press("menu:users", "group", fixture.member, {
      date: weekAgo,
    });
    expect(fixture.last()).toContain("People");

    await fixture.press(`users:${id("staff")}`, "group", fixture.member, {
      date: weekAgo,
    });
    expect(fixture.last()).toContain("Ravi");
    await fixture.press(fixture.button("Block"), "group", fixture.member, {
      date: weekAgo,
    });
    const confirmData = fixture.button("Confirm");
    // Expire the pending confirmation in SQL (6 minutes old).
    const past = new Date(Date.now() - 6 * 60_000).toISOString();
    fixture.t.sqlite.run("update telegram_pending_actions set expires_at = ?", [
      past,
    ]);
    await fixture.press(confirmData, "group", fixture.member, {
      date: weekAgo,
    });
    expect(fixture.last()).toContain("expired");
    expect(
      fixture.t.all("select status from users where id = ?", PEOPLE.staff.id),
    ).toEqual([{ status: "active" }]);
  });
});

describe("the developer's account", () => {
  test("is out of the group's reach, with no codes or controls", async () => {
    const fixture = bot();
    await startLogin(
      fixture.t.db,
      {
        requestId: crypto.randomUUID(),
        claimSecret: "A".repeat(43),
        identifier: phone("developer"),
      },
      { installationId: "new-device-000000001", platform: "web", label: "PC" },
    );
    await fixture.press("menu:users", "group");
    expect(fixture.lastCall()?.buttons.map((item) => item.text)).not.toContain(
      "Rohit · Main admin",
    );
    await fixture.press("menu:codes", "group");
    expect(fixture.last()).toContain("No one is waiting");

    const dev = id("developer");
    for (const data of [
      `users:${dev}`,
      `edit:${dev}`,
      `block:${dev}`,
      `reset:${dev}`,
      `code:${dev}`,
      `staff:${dev}`,
      `access:${dev}`,
      `devices:${dev}`,
      `revoke:${dev}:${telegramCompactId(deviceOf("developer"))}`,
    ]) {
      await fixture.press(data, "group");
      expect(fixture.last()).toContain("managed only in their private chat");
    }
    expect(
      fixture.t.all("select nonce from telegram_pending_actions"),
    ).toHaveLength(0);
  });

  test("shows developer card without raw ID, role or block buttons, and sends code privately", async () => {
    const fixture = bot();
    await fixture.press(`users:${id("developer")}`, "private");
    expect(fixture.last()).not.toContain(PEOPLE.developer.id);
    expect(fixture.lastCall()?.buttons.map((item) => item.text)).toEqual([
      "🔑 Give sign-in code",
      "✏️ Edit details",
      "📱 Devices",
      "🚪 Sign out everywhere",
      "⬅️ Back",
    ]);
    await fixture.press(fixture.button("Give sign-in code"), "private");
    await fixture.confirm("private");
    const code = fixture
      .messages()
      .filter((call) => call.text.includes("Created sign-in code"));
    expect(code.map((call) => call.chat)).toEqual([String(fixture.developer)]);
    expect(
      fixture.sent.filter((call) => call.chat === String(GROUP)),
    ).toHaveLength(0);
  });
});

describe("add staff, edit details, access draft and devices", () => {
  test("add staff asks one question at a time, catches bad/taken/both-skipped, allows Change something and offers next buttons", async () => {
    const fixture = bot();
    await fixture.press("flow:add", "private");
    expect(fixture.last()).toContain("Add staff (1 of 3)");
    await fixture.say("   ", "private");
    expect(fixture.last()).toContain("Please type their full name");
    await fixture.say("Kiran Shah", "private");

    // Bad phone re-asks with example.
    expect(fixture.last()).toContain("Add staff (2 of 3)");
    await fixture.say("abc", "private");
    expect(fixture.last()).toContain("98765 43210");
    // Taken phone is caught right away.
    await fixture.say(phone("staff"), "private");
    expect(fixture.last()).toContain("already uses that mobile number");
    // Skip phone -> email step.
    await fixture.press(fixture.button("Skip"), "private");
    expect(fixture.last()).toContain("Add staff (3 of 3)");
    // Skipping both phone and email is politely refused.
    await fixture.press(fixture.button("Skip"), "private");
    expect(fixture.last()).toContain("phone number or an email is needed");
    // Back returns to phone, enter a valid phone, then skip email.
    await fixture.press(fixture.button("Back"), "private");
    await fixture.say("92222 22222", "private");
    await fixture.press(fixture.button("Skip"), "private");

    // Review screen with Confirm, Change something, Cancel.
    expect(fixture.last()).toContain("Add this staff member?");
    expect(fixture.last()).toContain("Kiran Shah");
    expect(fixture.last()).toContain("+91 92222 22222");
    const supersededConfirm = fixture.button("Confirm");

    // Change something cancels the superseded pending action and updates just name.
    await fixture.press(fixture.button("Change something"), "private");
    await fixture.press(fixture.button("Name"), "private");
    await fixture.say("Kiran Patel", "private");
    expect(fixture.last()).toContain("Kiran Patel");
    expect(fixture.last()).toContain("+91 92222 22222");
    const latestConfirm = fixture.button("Confirm");

    // Old Confirm from before Change something cannot create the old user.
    await fixture.press(supersededConfirm, "private");
    expect(fixture.last()).toContain("cancelled");
    expect(
      fixture.t.all("select id from users where name = 'Kiran Shah'"),
    ).toHaveLength(0);

    // Confirming the updated review saves Kiran Patel and offers next steps.
    await fixture.press(latestConfirm, "private");
    expect(fixture.last()).toContain("Kiran Patel added");
    expect(fixture.lastCall()?.buttons.map((b) => b.text)).toContain(
      "🔐 Choose what they can open",
    );
    expect(fixture.lastCall()?.buttons.map((b) => b.text)).toContain(
      "🔑 Give sign-in code",
    );
  });

  test("access draft collects changes across areas and saves with ONE confirmation", async () => {
    const fixture = bot();
    await fixture.press(`users:${id("staff")}`, "private");
    await fixture.press(fixture.button("What they can open"), "private");
    await fixture.press(fixture.button("Orders: Hidden"), "private");
    await fixture.press(fixture.button("Edit"), "private");
    await fixture.press(fixture.button("Delete: Off"), "private");
    // Leaving without saving changes nothing and says so.
    await fixture.press(fixture.button("Leave without saving"), "private");
    expect(fixture.last()).toContain("Left without saving");
    expect(
      fixture.t.all("select access from users where id = ?", PEOPLE.staff.id),
    ).toEqual([
      {
        access: JSON.stringify({
          orders: "hidden",
          job_work: "hidden",
          challans: "hidden",
          tracker: "hidden",
          color_recipes: "hidden",
          masters: "hidden",
          delete: false,
        }),
      },
    ]);

    // Now collect multiple changes and save with ONE confirmation.
    await fixture.press(`access:${id("staff")}`, "private");
    await fixture.press(fixture.button("Orders: Hidden"), "private");
    await fixture.press(fixture.button("Edit"), "private");
    await fixture.press(fixture.button("Tracker: Hidden"), "private");
    await fixture.press(fixture.button("View"), "private");
    await fixture.press(fixture.button("Delete: Off"), "private");
    await fixture.press(fixture.button("Save changes"), "private");
    expect(fixture.last()).toContain("Orders: Hidden → Edit");
    expect(fixture.last()).toContain("Tracker: Hidden → View");
    expect(fixture.last()).toContain("Delete: Off → On");
    expect(
      fixture.t.all("select nonce from telegram_pending_actions"),
    ).toHaveLength(1);
    await fixture.confirm("private");
    const stored = JSON.parse(
      String(
        fixture.t.all(
          "select access from users where id = ?",
          PEOPLE.staff.id,
        )[0].access,
      ),
    ) as Record<string, unknown>;
    expect(stored).toMatchObject({
      orders: "edit",
      tracker: "view",
      delete: true,
    });
  });

  test("edit details warns about sign-out and supports Remove it when other contact exists", async () => {
    const fixture = bot();
    await fixture.press(`users:${id("staff")}`, "private");
    await fixture.press(fixture.button("Edit details"), "private");
    await fixture.press(fixture.button("Email"), "private");
    expect(fixture.last()).toContain("signs them out everywhere");
    await fixture.say("ravi@example.com", "private");
    expect(fixture.last()).toContain("will sign them out everywhere");
    await fixture.confirm("private");

    // Now both phone and email exist, so Remove it appears for Phone.
    await fixture.press(`edit:${id("staff")}`, "private");
    await fixture.press(fixture.button("Phone"), "private");
    await fixture.press(fixture.button("Remove it"), "private");
    await fixture.confirm("private");
    expect(
      fixture.t.all(
        "select phone, email from users where id = ?",
        PEOPLE.staff.id,
      ),
    ).toEqual([{ phone: null, email: "ravi@example.com" }]);
  });

  test("devices show friendly names without raw IDs and remove with confirmation", async () => {
    const fixture = bot();
    await fixture.press(`devices:${id("staff2")}`, "group");
    expect(fixture.last()).toContain("Sita's phone");
    expect(fixture.last()).toContain("Android phone");
    expect(fixture.last()).not.toContain(deviceOf("staff2"));
    await fixture.press(fixture.button("Remove Sita's phone"), "group");
    await fixture.confirm("group");
    expect(
      fixture.t.all(
        "select id from devices where id = ? and revoked_at is null",
        deviceOf("staff2"),
      ),
    ).toHaveLength(0);
  });

  test("find a person searches name and phone and hides developer in group", async () => {
    const fixture = bot();
    await fixture.press("flow:find", "group");
    await fixture.say("Rohit", "group", {
      replyToMessageId: fixture.lastQuestion()?.messageId,
    });
    expect(fixture.last()).toContain("No one matched");
    await fixture.press("flow:find", "group");
    await fixture.say("9000000004", "group", {
      replyToMessageId: fixture.lastQuestion()?.messageId,
    });
    expect(fixture.last()).toContain('Matches for "9000000004"');
    expect(fixture.button("Ravi")).toBe(`users:${id("staff")}`);
  });
});

describe("group isolation, duplicate deliveries and double taps", () => {
  test("two people run separate flows in the group using selective force_reply without mixing", async () => {
    const fixture = bot();
    const meena = fixture.member;
    const anil = fixture.member + 500;

    await fixture.press("flow:add", "group", meena, { name: "Meena" });
    const meenaQ = fixture.lastQuestion();
    expect(meenaQ?.replyMarkup).toMatchObject({
      force_reply: true,
      selective: true,
    });
    expect(meenaQ?.text).toContain(`tg://user?id=${meena}`);

    await fixture.press("flow:add", "group", anil, { name: "Anil" });
    const anilQ = fixture.lastQuestion();
    expect(anilQ?.text).toContain(`tg://user?id=${anil}`);

    // Someone else tapping Meena's button gets a short pop-up and nothing changes.
    const meenaCancelBtn = fixture
      .messages()
      .find((m) => m.text.includes("Options for Meena"))
      ?.buttons[0]?.callback_data;
    expect(meenaCancelBtn).toBeDefined();
    await fixture.press(meenaCancelBtn!, "group", anil, { name: "Anil" });
    expect(fixture.toasts().at(-1)?.toastText).toContain(
      "Only the person who started this",
    );

    // Reply to the wrong message is ignored.
    const countBefore = fixture.messages().length;
    await fixture.say("WrongReply", "group", {
      from: meena,
      name: "Meena",
      replyToMessageId: anilQ?.messageId,
    });
    expect(fixture.messages()).toHaveLength(countBefore);

    // Both answer their own questions independently.
    await fixture.say("Staff One", "group", {
      from: meena,
      name: "Meena",
      replyToMessageId: meenaQ?.messageId,
    });
    await fixture.say("Staff Two", "group", {
      from: anil,
      name: "Anil",
      replyToMessageId: anilQ?.messageId,
    });

    const drafts = fixture.t.all(
      "select actor_id, payload_json from telegram_drafts order by actor_id",
    );
    expect(drafts).toEqual([
      { actor_id: String(meena), payload_json: '{"name":"Staff One"}' },
      { actor_id: String(anil), payload_json: '{"name":"Staff Two"}' },
    ]);
  });

  test("duplicate update and double tap do not advance a flow twice or create duplicates", async () => {
    const fixture = bot();
    await fixture.press("flow:add", "private", fixture.developer, {
      updateId: 88001,
    });
    const afterFirst = fixture.messages().length;
    await fixture.press("flow:add", "private", fixture.developer, {
      updateId: 88001,
    });
    expect(fixture.messages()).toHaveLength(afterFirst);

    await fixture.say("Dup User", "private", { updateId: 88002 });
    await fixture.say("Dup User", "private", { updateId: 88002 });
    const draft = fixture.t.all("select revision, step from telegram_drafts");
    expect(draft).toEqual([{ revision: 2, step: "phone" }]);

    // Double tap Skip with the stale rev button does not jump past email.
    const skipBtn = fixture.button("Skip");
    await fixture.press(skipBtn, "private");
    expect(fixture.last()).toContain("Add staff (3 of 3)");
    await fixture.press(skipBtn, "private");
    expect(fixture.toasts().at(-1)?.toastText).toContain("earlier step");
  });

  test("drafts expire after 15 minutes and say nothing was saved", async () => {
    const fixture = bot();
    await fixture.press("flow:add", "private");
    const past = new Date(Date.now() - 16 * 60_000).toISOString();
    fixture.t.sqlite.run("update telegram_drafts set expires_at = ?", [past]);
    await fixture.say("Late Answer", "private");
    expect(fixture.last()).toContain("timed out after 15 minutes");
    expect(fixture.t.all("select actor_id from telegram_drafts")).toHaveLength(
      0,
    );
  });

  test("going to another screen drops the open question", async () => {
    const fixture = bot("developer", "staff");
    for (const leave of [
      () => fixture.say("/menu", "private"),
      () => fixture.press("menu:users", "private"),
    ]) {
      await fixture.press("flow:add", "private");
      expect(fixture.t.all("select * from telegram_drafts")).toHaveLength(1);
      await leave();
      expect(fixture.t.all("select * from telegram_drafts")).toHaveLength(0);
      await fixture.say("Hello there", "private");
      expect(fixture.last()).toContain("Choose what you want to do");
    }
  });

  test("a button on an alert opens a new message and leaves the alert", async () => {
    const fixture = bot("developer", "staff");
    await fixture.press(`new:users:${id("staff")}`, "group");
    expect(fixture.lastCall()?.method).toBe("sendMessage");
    await fixture.press(`users:${id("staff")}`, "group");
    expect(fixture.lastCall()?.method).toBe("editMessageText");
  });

  test("another group member tapping Confirm gets a pop-up and nothing changes", async () => {
    const fixture = bot();
    await fixture.press(`users:${id("staff")}`, "group", fixture.member);
    await fixture.press(fixture.button("Block"), "group", fixture.member);
    const confirmData = fixture.button("Confirm");
    await fixture.press(confirmData, "group", fixture.member + 500);
    expect(fixture.toasts().at(-1)?.toastText).toContain(
      "Only the person who asked",
    );
    expect(
      fixture.t.all("select status from users where id = ?", PEOPLE.staff.id),
    ).toEqual([{ status: "active" }]);
  });

  test("a staff code goes to the group, tap to copy, and signs them in", async () => {
    const fixture = bot();
    await fixture.press(`users:${id("staff")}`, "private");
    await fixture.press(fixture.button("Give sign-in code"), "private");
    await fixture.confirm("private");
    const notice = fixture
      .messages()
      .find((call) => call.text.includes("Created sign-in code"));
    expect(notice?.chat).toBe(String(GROUP));
    const code = /<code>([A-Z2-9]{4})-([A-Z2-9]{4})<\/code>/.exec(
      notice?.text ?? "",
    );
    const request = {
      requestId: crypto.randomUUID(),
      claimSecret: "A".repeat(43),
    };
    const meta = {
      installationId: "new-device-000000002",
      platform: "web",
      label: "PC",
    };
    await startLogin(
      fixture.t.db,
      { ...request, identifier: phone("staff") },
      meta,
    );
    const claimed = await claimLogin(
      fixture.t.db,
      { ...request, ticket: "", code: `${code?.[1]}${code?.[2]}` },
      meta,
      baseEnv.TOTP_ENCRYPTION_KEY,
    );
    expect(claimed?.userId).toBe(PEOPLE.staff.id);
    expect(
      JSON.stringify([
        fixture.t.all("select * from telegram_pending_actions"),
        fixture.t.all("select * from telegram_drafts"),
        fixture.t.all("select * from change_history"),
      ]),
    ).not.toContain(`${code?.[1]}${code?.[2]}`);
  });

  test("the last admin stays and every value in messages is HTML-escaped", async () => {
    const fixture = bot("developer", "admin");
    await fixture.press(`users:${id("admin")}`, "private");
    await fixture.press(fixture.button("Block"), "private");
    await fixture.confirm("private");
    expect(fixture.last()).toContain("at least one active admin");

    fixture.t.sqlite.run("update users set name = ? where id = ?", [
      '<a href="x">Evil</a> & co\nCode: AAAA',
      PEOPLE.admin.id,
    ]);
    await fixture.press(`users:${id("admin")}`, "private");
    expect(fixture.last()).toContain(
      '<b>&lt;a href="x"&gt;Evil&lt;/a&gt; &amp; co Code: AAAA</b>',
    );
    expect(fixture.last()).not.toContain("<a ");
  });

  test("a failed Telegram delivery never undoes a confirmed change", async () => {
    const fixture = bot();
    await fixture.press(`users:${id("staff")}`, "group");
    await fixture.press(fixture.button("Block"), "group");
    fixture.state.telegramDown = true;
    await fixture.confirm("group");
    expect(
      fixture.t.all("select status from users where id = ?", PEOPLE.staff.id),
    ).toEqual([{ status: "disabled" }]);
  });
});
