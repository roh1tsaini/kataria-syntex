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

type Sent = {
  method: string;
  chat: string;
  text: string;
  buttons: { text: string; callback_data: string }[];
};

/** A fresh database, bot and developer id: budgets are per person and isolate. */
function bot(...people: Person[]) {
  const developer = 20_000 + ++next;
  const member = 30_000 + next;
  const env = { ...baseEnv, TELEGRAM_ADMIN_ID: String(developer) } as Env;
  const t = world(...people);
  const sent: Sent[] = [];
  const state = { telegramDown: false };
  spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.telegram.org") return t.answer(init?.body);
    const method = url.pathname.split("/").at(-1) ?? "";
    const body = JSON.parse(String(init?.body)) as {
      chat_id?: string | number;
      text?: string;
      parse_mode?: string;
      reply_markup?: { inline_keyboard: Sent["buttons"][] };
    };
    if (method !== "answerCallbackQuery") expect(body.parse_mode).toBe("HTML");
    sent.push({
      method,
      chat: String(body.chat_id ?? ""),
      text: body.text ?? "",
      buttons: body.reply_markup?.inline_keyboard.flat() ?? [],
    });
    if (state.telegramDown) return new Response("down", { status: 503 });
    return Response.json({
      ok: true,
      result: method === "answerCallbackQuery" ? true : { message_id: 42 },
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
    },
  ) => {
    const from =
      options.from ?? (options.chat === "private" ? developer : member);
    update++;
    return {
      update_id: update,
      message: {
        message_id: update,
        from: { id: from, is_bot: false, first_name: options.name ?? "Meena" },
        chat: chatOf(options.chat, from),
        date: options.date ?? Math.floor(Date.now() / 1000),
        text,
        ...options.extra,
      },
    };
  };
  const say = (text: string, chat: "private" | "group", from?: number) =>
    post(message(text, { chat, from }));
  const press = (
    data: string,
    chat: "private" | "group",
    from = chat === "private" ? developer : member,
  ) => {
    update++;
    return post({
      update_id: update,
      callback_query: {
        id: `callback-${update}`,
        from: { id: from, is_bot: false, first_name: "Meena" },
        message: {
          message_id: 42,
          chat: chatOf(chat, from),
          date: Math.floor(Date.now() / 1000),
        },
        data,
      },
    });
  };
  const messages = () =>
    sent.filter((call) => call.method !== "answerCallbackQuery");
  const last = () => messages().at(-1)?.text ?? "";
  /** The callback data of the latest button with this label. */
  const button = (label: string) => {
    for (const call of [...messages()].reverse()) {
      const found = call.buttons.find((item) => item.text === label);
      if (found) return found.callback_data;
    }
    throw new Error(`no button ${label}`);
  };
  const confirm = (chat: "private" | "group") => press(button("Confirm"), chat);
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
    last,
    button,
    confirm,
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

  test("ignores everyone and everything outside its two chats, silently", async () => {
    const fixture = bot();
    const stale = Math.floor(Date.now() / 1000) - 301;
    // Ordinary group talk and commands that are not ours.
    await fixture.say("Lunch at 2?", "group");
    await fixture.say("/start_dinner", "group");
    // A group member or a stranger in private chat, and another group.
    await fixture.say("/users", "private", fixture.member);
    await fixture.say("/users", "private", 99);
    await fixture.post(
      fixture.message("/users", {
        chat: "group",
        extra: { chat: { id: -100111, type: "supergroup" } },
      }),
    );
    // A bot, a forged chat and an old message.
    await fixture.post(
      fixture.message("/users", {
        chat: "group",
        extra: { from: { id: 5, is_bot: true } },
      }),
    );
    await fixture.post(
      fixture.message("/users", {
        chat: "private",
        extra: { chat: { id: fixture.developer + 1, type: "private" } },
      }),
    );
    await fixture.post(
      fixture.message("/users", { chat: "group", date: stale }),
    );
    await fixture.press("menu:users", "private", fixture.member);
    await fixture.post(fixture.message("/users", { chat: "group" }), "wrong");
    expect(fixture.sent).toHaveLength(0);
    expect(fixture.t.queries).toHaveLength(0);
  });

  test("asks anonymous admins and channels to post as themselves", async () => {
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
    await anonymous("/users");
    expect(fixture.messages()).toHaveLength(1);
    expect(fixture.last()).toContain("Post as yourself");
    expect(fixture.messages()[0].chat).toBe(String(GROUP));
    expect(fixture.t.queries).toHaveLength(0);
  });

  test("answers where it was asked, and offers /setup only in private", async () => {
    const fixture = bot();
    await fixture.say("/help", "group");
    expect(fixture.messages().at(-1)?.chat).toBe(String(GROUP));
    expect(fixture.last()).toContain("/add_user");
    expect(fixture.last()).not.toContain("/setup");
    await fixture.say("hello", "private");
    expect(fixture.messages().at(-1)?.chat).toBe(String(fixture.developer));
    expect(fixture.last()).toContain("/setup");
    await fixture.say("/setup 9000000001", "group");
    expect(fixture.last()).toContain("only in the developer");
    await fixture.say("/whoami", "group");
    expect(fixture.last()).toContain("Trusted group");
  });
});

describe("the developer's account", () => {
  test("is out of the group's reach, with no codes or controls", async () => {
    const fixture = bot();
    // A developer sign-in is waiting.
    await startLogin(
      fixture.t.db,
      {
        requestId: crypto.randomUUID(),
        claimSecret: "A".repeat(43),
        identifier: phone("developer"),
      },
      { installationId: "new-device-000000001", platform: "web", label: "PC" },
    );
    await fixture.say("/users", "group");
    expect(
      fixture
        .messages()
        .at(-1)
        ?.buttons.map((item) => item.text),
    ).not.toContain("Rohit · Developer");
    await fixture.say("/codes", "group");
    expect(fixture.last()).toContain("No one is waiting");
    const dev = id("developer");
    const attempts = [
      `/users ${phone("developer")}`,
      `/devices ${phone("developer")}`,
      `/code ${phone("developer")}`,
      `/edit_user ${phone("developer")} | X | ${phone("developer")} | -`,
      `/block_user ${phone("developer")}`,
      `/reset_user ${phone("developer")}`,
      `/revoke_device ${phone("developer")} | ${deviceOf("developer")}`,
    ];
    for (const text of attempts) {
      await fixture.say(text, "group");
      expect(fixture.last()).toContain("Not allowed here");
    }
    for (const data of [
      `users:${dev}`,
      `edit-user:${dev}`,
      `block:${dev}`,
      `reset:${dev}`,
      `code:${dev}`,
      `staff:${dev}`,
      `access:${dev}`,
      `devices:${dev}`,
      `codes-for:${dev}`,
      `revoke:${dev}:${telegramCompactId(deviceOf("developer"))}`,
    ]) {
      await fixture.press(data, "group");
      expect(fixture.last()).toContain("Not allowed here");
    }
    expect(
      fixture.t.all("select nonce from telegram_pending_actions"),
    ).toHaveLength(0);
    for (const call of fixture.messages())
      expect(call.text).not.toContain(phone("developer"));
  });

  test("shows the developer their own account without role or block controls", async () => {
    const fixture = bot();
    await fixture.say(`/users ${phone("developer")}`, "private");
    expect(
      fixture
        .messages()
        .at(-1)
        ?.buttons.map((item) => item.text),
    ).toEqual([
      "Edit details",
      "Reset sign-in",
      "Create code",
      "Devices",
      "Signing in",
      "Users",
    ]);
    await fixture.press(fixture.button("Create code"), "private");
    await fixture.confirm("private");
    const code = fixture
      .messages()
      .filter((call) => call.text.includes("Created sign-in code"));
    expect(code.map((call) => call.chat)).toEqual([String(fixture.developer)]);
    expect(
      fixture.sent.filter((call) => call.chat === String(GROUP)),
    ).toHaveLength(0);
  });

  test("is never sent to the group, also when the private chat fails", async () => {
    const fixture = bot();
    await fixture.say(`/code ${phone("developer")}`, "private");
    fixture.state.telegramDown = true;
    await fixture.confirm("private");
    expect(
      fixture.sent.filter((call) => call.chat === String(GROUP)),
    ).toHaveLength(0);
  });
});

describe("changes from Telegram", () => {
  test("a group member adds staff after confirming, and only they can", async () => {
    const fixture = bot();
    await fixture.say("/add_user Kiran | 92222 22222 | -", "group");
    expect(fixture.last()).toContain("Add staff?");
    expect(fixture.last()).toContain("+919222222222");
    expect(fixture.t.all("select id from users")).toHaveLength(5);
    const data = fixture.button("Confirm");
    await fixture.press(data, "group", fixture.member + 500);
    expect(fixture.last()).toContain("Only the person who asked");
    await fixture.press(data, "private");
    expect(fixture.last()).toContain("Only the person who asked");
    await fixture.press(data, "group");
    expect(fixture.last()).toContain("<b>Done:</b> Person added. By Meena.");
    expect(
      fixture.t.all("select role, status from users where name = 'Kiran'"),
    ).toEqual([{ role: "staff", status: "active" }]);
    expect(
      fixture.t.all("select actor_name, action from change_history"),
    ).toEqual([{ actor_name: "Meena (Telegram)", action: "added" }]);
    await fixture.press(data, "group");
    expect(fixture.last()).toContain("already done");
    expect(fixture.t.all("select id from users")).toHaveLength(6);
  });

  test("cancel changes nothing", async () => {
    const fixture = bot();
    await fixture.say(`/block_user ${phone("staff")}`, "group");
    const confirmData = fixture.button("Confirm");
    await fixture.press(fixture.button("Cancel"), "group");
    expect(fixture.last()).toContain("Cancelled");
    await fixture.press(confirmData, "group");
    expect(fixture.last()).toContain("was cancelled");
    expect(
      fixture.t.all("select id from users where status = 'disabled'"),
    ).toHaveLength(0);
  });

  test("a staff code goes to the group, tap to copy, and signs them in", async () => {
    const fixture = bot();
    await fixture.press(`users:${id("staff")}`, "private");
    await fixture.press(fixture.button("Create code"), "private");
    await fixture.confirm("private");
    const notice = fixture
      .messages()
      .find((call) => call.text.includes("Created sign-in code"));
    expect(notice?.chat).toBe(String(GROUP));
    expect(notice?.text).toContain("Ravi");
    expect(notice?.text).toContain(phone("staff"));
    expect(fixture.last()).toContain("sent to the trusted group");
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
    // Codes never reach the confirmation store or History.
    expect(
      JSON.stringify([
        fixture.t.all("select * from telegram_pending_actions"),
        fixture.t.all("select * from change_history"),
      ]),
    ).not.toContain(`${code?.[1]}${code?.[2]}`);
  });

  test("access and roles are set with buttons", async () => {
    const fixture = bot();
    await fixture.press(`users:${id("staff")}`, "group");
    await fixture.press(fixture.button("Access"), "group");
    await fixture.press(fixture.button("Orders: Hidden"), "group");
    await fixture.press(fixture.button("Edit"), "group");
    await fixture.confirm("group");
    await fixture.press(`access:${id("staff")}`, "group");
    await fixture.press(fixture.button("Delete: Off"), "group");
    await fixture.confirm("group");
    const stored = () =>
      JSON.parse(
        String(
          fixture.t.all(
            "select access from users where id = ?",
            PEOPLE.staff.id,
          )[0].access,
        ),
      ) as Record<string, unknown>;
    expect(stored()).toMatchObject({
      orders: "edit",
      job_work: "hidden",
      delete: true,
    });
    await fixture.press(`users:${id("staff")}`, "group");
    await fixture.press(fixture.button("Make admin"), "group");
    await fixture.confirm("group");
    expect(
      fixture.t.all("select role from users where id = ?", PEOPLE.staff.id),
    ).toEqual([{ role: "admin" }]);
    await fixture.press(`users:${id("staff")}`, "group");
    await fixture.press(fixture.button("Make staff"), "group");
    await fixture.confirm("group");
    expect(stored()).toMatchObject({ orders: "hidden", delete: false });
    await fixture.say("/history", "group");
    expect(fixture.last()).toContain("• Orders: Hidden → Edit");
    expect(fixture.last()).toContain("• Delete: Off → On");
    expect(fixture.last()).toContain(
      "<b>Meena (Telegram)</b> edited User Ravi",
    );
  });

  test("the last admin stays", async () => {
    const fixture = bot("developer", "admin");
    await fixture.say(`/block_user ${phone("admin")}`, "private");
    await fixture.confirm("private");
    expect(fixture.last()).toContain("At least one active admin");
    expect(fixture.t.all("select status from users")).toEqual([
      { status: "active" },
      { status: "active" },
    ]);
  });

  test("editing uses - for a blank and devices can be removed", async () => {
    const fixture = bot();
    await fixture.say(
      `/edit_user ${phone("staff")} | Ravi K | - | ravi@example.com`,
      "group",
    );
    await fixture.confirm("group");
    expect(
      fixture.t.all(
        "select name, phone, email from users where id = ?",
        PEOPLE.staff.id,
      ),
    ).toEqual([{ name: "Ravi K", phone: null, email: "ravi@example.com" }]);
    await fixture.say(`/devices ${phone("staff2")}`, "group");
    await fixture.press(fixture.button("Remove Sita's phone"), "group");
    await fixture.confirm("group");
    expect(
      fixture.t.all(
        "select id from devices where id = ? and revoked_at is null",
        deviceOf("staff2"),
      ),
    ).toHaveLength(0);
  });

  test("every value in a message is escaped", async () => {
    const fixture = bot();
    fixture.t.sqlite.run("update users set name = ? where id = ?", [
      '<a href="x">Evil</a> & co\nCode: AAAA',
      PEOPLE.staff.id,
    ]);
    await fixture.press(`users:${id("staff")}`, "group");
    expect(fixture.last()).toContain(
      '<b>&lt;a href="x"&gt;Evil&lt;/a&gt; &amp; co Code: AAAA</b>',
    );
    expect(fixture.last()).not.toContain("<a ");
  });

  test("a failed message never undoes a confirmed change", async () => {
    const fixture = bot();
    await fixture.say(`/block_user ${phone("staff")}`, "group");
    fixture.state.telegramDown = true;
    await fixture.confirm("group");
    expect(
      fixture.t.all("select status from users where id = ?", PEOPLE.staff.id),
    ).toEqual([{ status: "disabled" }]);
  });

  test("/setup makes the developer and sends its code to the private chat only", async () => {
    const fixture = bot("developer");
    for (const table of ["sessions", "devices", "users"])
      fixture.t.sqlite.run(`delete from ${table}`);
    await fixture.say("/add_user Kiran | 9222222222 | -", "group");
    expect(fixture.last()).toContain("Run /setup MOBILE");
    await fixture.say("/setup 9000000001", "private");
    await fixture.confirm("private");
    const code = fixture
      .messages()
      .filter((call) => call.text.includes("Developer setup code"));
    expect(code.map((call) => call.chat)).toEqual([String(fixture.developer)]);
    expect(code[0].text).toMatch(/<code>[A-Z2-9]{4}-[A-Z2-9]{4}<\/code>/);
    expect(fixture.t.all("select role, status from users")).toEqual([
      { role: "developer", status: "pending" },
    ]);
    await fixture.say("/setup 9111111111", "private");
    await fixture.confirm("private");
    expect(fixture.last()).toContain("only on an empty database");
  });

  test("status, logs and waiting requests answer", async () => {
    const fixture = bot();
    await fixture.say("/status", "group");
    expect(fixture.last()).toContain("database is responding");
    await fixture.say("/logs", "group");
    expect(fixture.last()).toContain("Failure logs are unavailable");
    await startLogin(
      fixture.t.db,
      {
        requestId: crypto.randomUUID(),
        claimSecret: "A".repeat(43),
        identifier: phone("staff"),
      },
      { installationId: "new-device-000000003", platform: "web", label: "<i>" },
    );
    await fixture.say("/codes", "group");
    expect(fixture.last()).toContain("Ravi (Staff)");
    expect(fixture.last()).toContain("<code>&lt;i&gt;</code>");
  });
});
