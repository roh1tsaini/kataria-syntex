import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Env } from "../env";
import { telegramRoute } from "./telegram";
import { app } from "../index";
import { telegramExpandId } from "../auth/telegram-input";

afterEach(() => mock.restore());

type Row = Record<string, string | number | null>;
type Step = {
  query: RegExp;
  row?: Row | (() => Row);
  changed?: number;
  unreachable?: boolean;
  inspect?: (query: string, body: Record<string, unknown>) => void;
};

const ownerTelegramId = 12345;
const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
  TELEGRAM_ADMIN_ID: String(ownerTelegramId),
  TELEGRAM_WEBHOOK_SECRET: "webhook-test".padEnd(32, "x"),
  TELEGRAM_BOT_TOKEN: "test-token",
} as Env;

const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };

function providerAndDatabase(
  steps: Step[],
  failDelivery: boolean | (() => boolean) = false,
) {
  let position = 0;
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const queries: string[] = [];
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const url = new URL(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url,
        );
        const body: unknown =
          typeof init?.body === "string" ? JSON.parse(init.body) : null;
        if (!body || typeof body !== "object" || Array.isArray(body))
          throw new Error("invalid_fixture_body");
        if (url.origin === "https://api.telegram.org") {
          const method = url.pathname.split("/").at(-1) ?? "";
          calls.push({ method, body: body as Record<string, unknown> });
          if (
            (typeof failDelivery === "function"
              ? failDelivery()
              : failDelivery) &&
            method !== "answerCallbackQuery"
          )
            return Response.json(
              { ok: false, error_code: 503 },
              { status: 503 },
            );
          return Response.json({
            ok: true,
            result:
              method === "answerCallbackQuery" ? true : { message_id: 42 },
          });
        }
        if (!("query" in body) || typeof body.query !== "string")
          throw new Error("unexpected_external_request");
        const step = steps[position++];
        if (!step) throw new Error("unexpected_database_statement");
        queries.push(body.query);
        expect(body.query).toMatch(step.query);
        if (step.unreachable) throw new Error("database_unreachable");
        step.inspect?.(body.query, body as Record<string, unknown>);
        const row = typeof step.row === "function" ? step.row() : step.row;
        const fields =
          /^select (.+?) from /i
            .exec(body.query)?.[1]
            ?.split(", ")
            .map(
              (field) => [...field.matchAll(/`([^`]+)`/g)].at(-1)?.[1] ?? field,
            ) ?? [];
        return Response.json(
          {
            rows: row
              ? [
                  fields.map((field) =>
                    row[field] == null ? null : String(row[field]),
                  ),
                ]
              : [],
            types: fields.map((name) => ({
              name,
              type: typeof row?.[name] === "number" ? "INT" : "VARCHAR",
            })),
            rowsAffected: step.changed ?? 0,
          },
          { headers: { "TiDB-Session": "telegram-route-test" } },
        );
      },
      { preconnect: () => {} },
    ),
  );
  return { calls, queries, done: () => expect(position).toBe(steps.length) };
}

function message(text: string, actor = ownerTelegramId, update = 100) {
  return {
    update_id: update,
    message: {
      message_id: update,
      from: { id: actor, is_bot: false },
      chat: { id: actor, type: "private" },
      date: Math.floor(Date.now() / 1000),
      text,
    },
  };
}

function groupMessage(text: string, actor = ownerTelegramId, update = 100) {
  return {
    update_id: update,
    message: {
      message_id: update,
      from: { id: actor, is_bot: false },
      chat: { id: -1001234567890, type: "supergroup" },
      date: Math.floor(Date.now() / 1000),
      text,
    },
  };
}

function callback(data: string, actor = ownerTelegramId, update = 101) {
  return {
    update_id: update,
    callback_query: {
      id: `callback-${update}`,
      from: { id: actor, is_bot: false },
      message: {
        message_id: 42,
        chat: { id: actor, type: "private" },
        date: Math.floor(Date.now() / 1000),
      },
      data,
    },
  };
}

function post(body: unknown, secret = env.TELEGRAM_WEBHOOK_SECRET ?? "") {
  return telegramRoute.request(
    "http://localhost/webhook",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": secret,
      },
      body: JSON.stringify(body),
    },
    env,
  );
}

function postApi(body: unknown, secret = env.TELEGRAM_WEBHOOK_SECRET ?? "") {
  return app.request(
    "http://localhost/api/telegram/webhook",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": secret,
      },
      body: JSON.stringify(body),
    },
    env,
  );
}

function pendingRow(options: {
  nonce: string;
  actionKind: string;
  payloadJson: string;
  consumed: boolean;
}): Row {
  return {
    nonce: options.nonce,
    source_update_id: "100",
    actor_id: String(ownerTelegramId),
    chat_id: String(ownerTelegramId),
    action_kind: options.actionKind,
    payload_json: options.payloadJson,
    status: options.consumed ? "consumed" : "pending",
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 240_000).toISOString(),
    consumed_at: options.consumed ? new Date().toISOString() : null,
    cancelled_at: null,
  };
}

describe("Telegram webhook administration", () => {
  test("the API rejects a forged webhook before reading an oversized body", async () => {
    const fixture = providerAndDatabase([]);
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
      env,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(fixture.calls).toHaveLength(0);
    fixture.done();
  });

  test("rejects a wrong webhook secret before any database or provider request", async () => {
    const fixture = providerAndDatabase([]);
    expect((await postApi(message("/help"), "wrong")).status).toBe(401);
    expect(fixture.calls).toHaveLength(0);
    fixture.done();
  });

  test("group updates yield no actor and execute no commands", async () => {
    const fixture = providerAndDatabase([]);
    expect((await post(groupMessage("/users"))).status).toBe(200);
    expect((await post(groupMessage("/help"))).status).toBe(200);
    expect((await post(groupMessage("/setup +919876543210"))).status).toBe(200);
    expect(fixture.calls).toHaveLength(0);
    expect(fixture.queries).toHaveLength(0);
    fixture.done();
  });

  test("a private chat where sender id != chat id grants no authority", async () => {
    const fixture = providerAndDatabase([]);
    const forged = {
      update_id: 100,
      message: {
        message_id: 100,
        from: { id: ownerTelegramId, is_bot: false },
        chat: { id: 67890, type: "private" },
        date: Math.floor(Date.now() / 1000),
        text: "/users",
      },
    };
    expect((await post(forged)).status).toBe(200);
    expect(fixture.calls).toHaveLength(0);
    fixture.done();
  });

  test("a stale message timestamp grants no authority", async () => {
    const fixture = providerAndDatabase([]);
    const stale = {
      update_id: 100,
      message: {
        message_id: 100,
        from: { id: ownerTelegramId, is_bot: false },
        chat: { id: ownerTelegramId, type: "private" },
        date: Math.floor(Date.now() / 1000) - 301,
        text: "/users",
      },
    };
    expect((await post(stale)).status).toBe(200);
    expect(fixture.calls).toHaveLength(0);
    fixture.done();
  });

  test("a non-owner private user gets silence and no database access", async () => {
    const fixture = providerAndDatabase([]);
    expect((await post(message("/help", 67890))).status).toBe(200);
    expect(fixture.calls).toHaveLength(0);
    expect(fixture.queries).toHaveLength(0);
    fixture.done();
  });

  test("primary-owner help works without database access and lists clean commands", async () => {
    const fixture = providerAndDatabase([]);
    expect((await post(message("/help"))).status).toBe(200);
    const text = String(fixture.calls[0]?.body.text ?? "");
    expect(text).toContain("/add_user");
    expect(text).toContain("/setup");
    expect(text).not.toContain("/add_staff");
    expect(text).not.toContain("/roles");
    expect(text).not.toContain("/admins");
    expect(fixture.calls[0]?.body.reply_markup).toBeDefined();
    expect(fixture.queries).toHaveLength(0);
    fixture.done();
  });

  test("/add_user confirms once despite replay and writes a clean user action", async () => {
    let nonce = "";
    let completed = false;
    let usersCreated = 0;
    const payloadJson = JSON.stringify({
      input: { email: null, name: "Ravi", phone: "+919876543210" },
    });
    const pending = () =>
      pendingRow({
        nonce,
        actionKind: "user.create",
        payloadJson,
        consumed: completed,
      });
    const ownerSetting = {
      query: /from `app_settings`.*limit 1$/,
      row: { value: "00000000-0000-4000-8000-000000000001" },
    };
    const fixture = providerAndDatabase([
      ownerSetting,
      begin,
      {
        query: /^insert into `telegram_pending_actions`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'user.create'");
          expect(sql).toContain("'12345'");
        },
      },
      commit,
      { query: /from `telegram_pending_actions`/, row: pending },
      begin,
      { query: /from `telegram_pending_actions`/, row: pending },
      { query: /^update `telegram_pending_actions`/, changed: 1 },
      ownerSetting,
      {
        query: /^insert into `users`/,
        changed: 1,
        inspect: (sql) => {
          usersCreated++;
          expect(sql).toContain("+919876543210");
          expect(sql).toContain("'active'");
          expect(sql).not.toContain("username");
          expect(sql).not.toContain("role");
        },
      },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'user.create'");
          expect(sql).toContain("'12345'");
        },
      },
      {
        query: /^COMMIT$/,
        inspect: () => {
          completed = true;
        },
      },
      { query: /from `telegram_pending_actions`/, row: pending },
    ]);
    expect(
      (await post(message("/add_user Ravi | +919876543210 | -"))).status,
    ).toBe(200);
    expect(usersCreated).toBe(0);
    const markup = fixture.calls[0]?.body.reply_markup as
      { inline_keyboard?: { callback_data: string }[][] } | undefined;
    const data = markup?.inline_keyboard?.[0]?.[0]?.callback_data;
    if (!data) throw new Error("confirmation_not_offered");
    nonce = telegramExpandId(data.split(":")[1] ?? "") ?? "";
    expect(nonce).not.toBe("");
    expect((await post(callback(data))).status).toBe(200);
    expect(usersCreated).toBe(1);
    expect(
      fixture.calls.some(
        (call) =>
          call.method === "editMessageText" &&
          String(call.body.text).includes("User created"),
      ),
    ).toBe(true);
    expect((await post(callback(data, ownerTelegramId, 102))).status).toBe(200);
    expect(usersCreated).toBe(1);
    expect(fixture.calls.at(-1)?.body.text).toContain("already completed");
    expect(
      fixture.queries.some((query) =>
        /from `sessions`|totp_verified/.test(query),
      ),
    ).toBe(false);
    fixture.done();
  });

  test("/add_user is blocked until /setup creates the owner", async () => {
    const fixture = providerAndDatabase([
      { query: /from `app_settings`.*limit 1$/ },
    ]);
    expect(
      (await post(message("/add_user Ravi | +919876543210 | -"))).status,
    ).toBe(200);
    expect(fixture.calls).toHaveLength(1);
    expect(String(fixture.calls[0]?.body.text)).toContain(
      "Run /setup MOBILE first",
    );
    expect(
      fixture.queries.some((query) =>
        /insert into `telegram_pending_actions`/.test(query),
      ),
    ).toBe(false);
    fixture.done();
  });

  test("/setup confirms once, creates the owner and sends the 8-digit code to the private chat", async () => {
    let nonce = "";
    let completed = false;
    let setupSql = "";
    const payloadJson = JSON.stringify({ phone: "+919876543210" });
    const pending = () =>
      pendingRow({
        nonce,
        actionKind: "owner.otp.issue",
        payloadJson,
        consumed: completed,
      });
    const fixture = providerAndDatabase([
      begin,
      {
        query: /^insert into `telegram_pending_actions`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'owner.otp.issue'");
          expect(sql).toContain("+919876543210");
        },
      },
      commit,
      { query: /from `telegram_pending_actions`/, row: pending },
      begin,
      { query: /from `telegram_pending_actions`/, row: pending },
      { query: /^update `telegram_pending_actions`/, changed: 1 },
      { query: /^insert into `app_settings`/, changed: 0 },
      {
        query: /from `app_settings`.*for update$/,
        row: {
          key: "super_admin_user_id",
          value: "",
          updated_at: new Date().toISOString(),
        },
      },
      { query: /^select `id` from `users`.*limit 1$/ },
      {
        query: /^insert into `users`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("+919876543210");
          expect(sql).toContain("'pending'");
        },
      },
      { query: /^update `app_settings` set `value`/, changed: 1 },
      { query: /^update `login_codes` set/, changed: 0 },
      {
        query: /^insert into `login_codes`/,
        changed: 1,
        inspect: (sql) => {
          setupSql = sql;
          expect(sql).toContain("setup-code:");
        },
      },
      {
        query: /^insert into `management_events`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("'owner.otp.issue'");
        },
      },
      {
        query: /^COMMIT$/,
        inspect: () => {
          completed = true;
        },
      },
    ]);
    expect((await post(message("/setup +919876543210"))).status).toBe(200);
    const markup = fixture.calls[0]?.body.reply_markup as
      { inline_keyboard?: { callback_data: string }[][] } | undefined;
    const data = markup?.inline_keyboard?.[0]?.[0]?.callback_data;
    if (!data) throw new Error("confirmation_not_offered");
    nonce = telegramExpandId(data.split(":")[1] ?? "") ?? "";
    expect((await post(callback(data))).status).toBe(200);
    const codeMessage = fixture.calls
      .filter((call) => call.method === "sendMessage")
      .map((call) => String(call.body.text ?? ""))
      .find((text) => text.includes("threads. owner setup"));
    expect(codeMessage).toBeDefined();
    const code = /Code: (\d{8})/.exec(codeMessage ?? "")?.[1];
    expect(code).toMatch(/^\d{8}$/);
    expect(setupSql).not.toContain(code ?? "");
    expect(
      fixture.calls.some(
        (call) =>
          call.method === "editMessageText" &&
          String(call.body.text).includes("Owner OTP issued"),
      ),
    ).toBe(true);
    fixture.done();
  });
});
