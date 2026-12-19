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
  /** The TiDB connection itself fails, as in an outage. */
  unreachable?: boolean;
  inspect?: (query: string) => void;
};

const ownerId = "00000000-0000-4000-8000-000000000001";
const roleId = "00000000-0000-4000-8000-000000000002";
const ownerTelegramId = 12345;
const adminTelegramId = 67890;

const env = {
  DATABASE_URL: "mysql://test:test@database.example.invalid/test",
  TELEGRAM_ADMIN_ID: String(ownerTelegramId),
  TELEGRAM_WEBHOOK_SECRET: "webhook-test".padEnd(32, "x"),
  TELEGRAM_BOT_TOKEN: "test-token",
} as Env;

const role: Row = {
  id: roleId,
  name: "Stock viewer",
  name_key: "stock viewer",
  permissions: '["stock.view"]',
  all_work_permissions: 0,
  version: 1,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  created_by: ownerId,
  updated_by: ownerId,
};
const owner: Row = {
  id: ownerId,
  name: "Owner",
  role: "super_admin",
  status: "active",
  permission_version: 1,
  approved_by: ownerId,
};
const begin: Step = { query: /^BEGIN$/ };
const commit: Step = { query: /^COMMIT$/ };
const setting: Step = { query: /from `app_settings`/, row: { value: ownerId } };
const lockedOwner: Step = { query: /from `users`.*for update/, row: owner };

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
        step.inspect?.(body.query);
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

/**
 * A private-chat message update: the sender's own numeric id is both the
 * actor and the chat id, and the chat type is "private". This is the only
 * chat shape that grants command authority.
 */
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

/** A group-chat message update: grants no command authority whatsoever. */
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
    expect((await post(message("/help"), "wrong")).status).toBe(401);
    expect(fixture.calls).toHaveLength(0);
    fixture.done();
  });

  test("group updates yield no actor and execute no commands", async () => {
    const fixture = providerAndDatabase([]);
    // Even the primary owner's group messages grant zero command authority.
    expect((await post(groupMessage("/staff"))).status).toBe(200);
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
        chat: { id: adminTelegramId, type: "private" },
        date: Math.floor(Date.now() / 1000),
        text: "/staff",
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
        text: "/staff",
      },
    };
    expect((await post(stale)).status).toBe(200);
    expect(fixture.calls).toHaveLength(0);
    fixture.done();
  });

  test("the removed /recover command gets no special handling", async () => {
    // /recover is not a known command; it falls through to the shared bot
    // handler, which checks the sender's ACL and shows help.
    const fixture = providerAndDatabase([
      {
        query: /from `telegram_admins`/,
        row: { telegram_id: String(adminTelegramId), enabled: 1 },
      },
    ]);
    expect((await post(message("/recover", adminTelegramId))).status).toBe(200);
    // No owner-recovery queries (owner_enrollment, app_settings owner reads).
    expect(
      fixture.queries.some((query) =>
        /owner_enrollment|owner_setup/.test(query),
      ),
    ).toBe(false);
    fixture.done();
  });

  test("primary-owner help works without database access", async () => {
    const fixture = providerAndDatabase([]);
    expect((await post(message("/help"))).status).toBe(200);
    expect(fixture.calls[0]?.body.text).toContain("/add_staff");
    expect(fixture.calls[0]?.body.reply_markup).toBeDefined();
    expect(fixture.queries).toHaveLength(0);
    fixture.done();
  });

  test("primary-owner status reports database reachability from the private chat", async () => {
    const fixture = providerAndDatabase([begin, setting, lockedOwner, commit]);
    expect((await post(message("/status", ownerTelegramId, 101))).status).toBe(
      200,
    );
    expect(String(fixture.calls.at(-1)?.body.chat_id)).toBe(
      String(ownerTelegramId),
    );
    expect(fixture.calls.at(-1)?.body.text).toContain("Bot reachable");
    fixture.done();
  });

  test("primary owner logs recheck the database owner account before reading diagnostics", async () => {
    const fixture = providerAndDatabase([begin, setting, lockedOwner, commit]);
    expect((await post(message("/logs"))).status).toBe(200);
    expect(fixture.calls.at(-1)?.body.text).toContain(
      "Failure logs are currently unavailable",
    );
    expect(fixture.queries.some((query) => /from `users`/.test(query))).toBe(
      true,
    );
    fixture.done();
  });

  test("a disabled database owner account cannot read diagnostics as primary owner", async () => {
    const fixture = providerAndDatabase([
      begin,
      setting,
      {
        query: /from `users`.*for update/,
        row: { ...owner, status: "disabled" },
      },
      { query: /^ROLLBACK$/ },
    ]);
    expect((await post(message("/logs"))).status).toBe(200);
    expect(fixture.calls.at(-1)?.body.text).toContain(
      "not available for Telegram user 12345",
    );
    expect(fixture.calls.at(-1)?.body.text).not.toContain(
      "Failure logs are currently unavailable",
    );
    fixture.done();
  });

  test("a TiDB outage still shows diagnostics to the primary owner with a warning", async () => {
    const fixture = providerAndDatabase([
      begin,
      setting,
      { query: /from `users`.*for update/, unreachable: true },
      { query: /^ROLLBACK$/ },
    ]);
    expect((await post(message("/logs"))).status).toBe(200);
    const text = String(fixture.calls.at(-1)?.body.text ?? "");
    expect(text).toContain(
      "Database unreachable; owner authority could not be re-verified.",
    );
    expect(text).toContain("Failure logs are currently unavailable");
    fixture.done();
  });

  test("a TiDB outage fails closed for an administrator who is not the primary owner", async () => {
    const fixture = providerAndDatabase([
      {
        query: /from `telegram_admins`/,
        row: { telegram_id: String(adminTelegramId), enabled: 1 },
      },
      begin,
      setting,
      { query: /from `users`.*for update/, unreachable: true },
      { query: /^ROLLBACK$/ },
    ]);
    expect((await post(message("/logs", adminTelegramId))).status).toBe(200);
    const text = String(fixture.calls.at(-1)?.body.text ?? "");
    expect(text).not.toContain(
      "Database unreachable; owner authority could not be re-verified.",
    );
    expect(text).not.toContain("Failure logs are currently unavailable");
    expect(text).toContain("Could not confirm this request");
    fixture.done();
  });

  test("/setup from a non-primary administrator is denied", async () => {
    const fixture = providerAndDatabase([
      {
        query: /from `telegram_admins`/,
        row: { telegram_id: String(adminTelegramId), enabled: 1 },
      },
    ]);
    expect(
      (await post(message("/setup +919876543210", adminTelegramId))).status,
    ).toBe(200);
    expect(fixture.calls.at(-1)?.body.text).toContain(
      "Only the primary owner can run /setup",
    );
    fixture.done();
  });

  test("/setup from a stranger gets silence", async () => {
    const fixture = providerAndDatabase([
      {
        query: /from `telegram_admins`/,
        row: undefined,
      },
    ]);
    expect((await post(message("/setup +919876543210", 99999))).status).toBe(
      200,
    );
    // Stranger: authorizeTelegramAdmin throws, ownerSetup returns silently.
    expect(
      fixture.calls.filter((call) => call.method === "sendMessage"),
    ).toHaveLength(0);
    fixture.done();
  });

  test.each([false, true])(
    "staff creation is confirmed once despite replay (delivery failure after commit: %s)",
    async (failAfterCommit) => {
      let nonce = "";
      let completed = false;
      let staffCreated = 0;
      const payload = JSON.stringify({
        input: {
          email: null,
          name: "New operator",
          phone: "+919111222333",
          username: "new.operator",
          workRoleId: roleId,
        },
      });
      const pending = (): Row => ({
        nonce,
        source_update_id: "100",
        actor_id: String(ownerTelegramId),
        group_id: String(ownerTelegramId),
        action_kind: "staff.create",
        payload_json: payload,
        status: completed ? "consumed" : "pending",
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 240_000).toISOString(),
        consumed_at: completed ? new Date().toISOString() : null,
        cancelled_at: null,
      });
      const fixture = providerAndDatabase(
        [
          begin,
          setting,
          lockedOwner,
          { query: /from `work_roles`/, row: role },
          commit,
          begin,
          { query: /^insert into `telegram_pending_actions`/, changed: 1 },
          commit,
          { query: /from `telegram_pending_actions`/, row: pending },
          { query: /from `telegram_pending_actions`/, row: pending },
          begin,
          setting,
          lockedOwner,
          { query: /from `telegram_pending_actions`/, row: pending },
          { query: /^update `telegram_pending_actions`/, changed: 1 },
          { query: /from `work_roles`.*for update/, row: role },
          {
            query: /^insert into `users`/,
            changed: 1,
            inspect: () => {
              staffCreated++;
            },
          },
          {
            query: /^insert into `management_events`/,
            changed: 1,
            inspect: (sql) => {
              expect(sql).toContain("'telegram'");
              expect(sql).toContain(`'${ownerTelegramId}'`);
            },
          },
          {
            query: /^COMMIT$/,
            inspect: () => {
              completed = true;
            },
          },
          { query: /from `telegram_pending_actions`/, row: pending },
        ],
        () => completed && failAfterCommit,
      );
      expect(
        (
          await post(
            message(
              "/add_staff New operator | new.operator | +919111222333 | - | Stock viewer",
            ),
          )
        ).status,
      ).toBe(200);
      expect(staffCreated).toBe(0);
      const markup = fixture.calls[0]?.body.reply_markup as
        { inline_keyboard?: { callback_data: string }[][] } | undefined;
      const data = markup?.inline_keyboard?.[0]?.[0]?.callback_data;
      if (!data) throw new Error("confirmation_not_offered");
      nonce = telegramExpandId(data.split(":")[1] ?? "") ?? "";
      expect(nonce).not.toBe("");
      expect((await post(callback(data))).status).toBe(200);
      expect(staffCreated).toBe(1);
      expect(
        fixture.calls.some(
          (call) =>
            call.method === "editMessageText" &&
            String(call.body.text).includes("Staff account created"),
        ),
      ).toBe(true);
      expect((await post(callback(data, ownerTelegramId, 102))).status).toBe(
        200,
      );
      expect(staffCreated).toBe(1);
      expect(fixture.calls.at(-1)?.body.text).toContain("already completed");
      expect(
        fixture.queries.some((query) =>
          /from `sessions`|totp_verified/.test(query),
        ),
      ).toBe(false);
      fixture.done();
    },
  );

  test.each([
    ["/add_role Orders team | orders,orders_view", false],
    ["/edit_role Stock viewer | permissions=orders,orders_view", true],
  ])("role command %s resolves order aliases", async (command, editing) => {
    const fixture = providerAndDatabase([
      ...(editing
        ? [
            begin,
            setting,
            lockedOwner,
            { query: /from `work_roles`/, row: role },
            commit,
          ]
        : []),
      begin,
      {
        query: /^insert into `telegram_pending_actions`/,
        changed: 1,
        inspect: (sql) => {
          expect(sql).toContain("orders.manage");
          expect(sql).toContain("orders.view");
        },
      },
      commit,
    ]);
    expect((await post(message(command))).status).toBe(200);
    expect(fixture.calls.at(-1)?.body.text).toContain("orders.manage");
    expect(fixture.calls.at(-1)?.body.text).toContain("orders.view");
    fixture.done();
  });

  test.each([
    ["/add_role Dispatch team | packing,challans", false],
    ["/edit_role Stock viewer | permissions=packing,challans", true],
  ])(
    "role command %s resolves packing and challan aliases",
    async (command, editing) => {
      const fixture = providerAndDatabase([
        ...(editing
          ? [
              begin,
              setting,
              lockedOwner,
              { query: /from `work_roles`/, row: role },
              commit,
            ]
          : []),
        begin,
        {
          query: /^insert into `telegram_pending_actions`/,
          changed: 1,
          inspect: (sql) => {
            expect(sql).toContain("packing.manage");
            expect(sql).toContain("challans.manage");
          },
        },
        commit,
      ]);
      expect((await post(message(command))).status).toBe(200);
      const text = String(fixture.calls.at(-1)?.body.text ?? "");
      expect(text).toContain("packing.manage");
      expect(text).toContain("challans.manage");
      fixture.done();
    },
  );

  test("a different allowed administrator cannot consume someone else's confirmation", async () => {
    const fixture = providerAndDatabase([
      {
        query: /from `telegram_admins`/,
        row: { telegram_id: String(adminTelegramId), enabled: 1 },
      },
      {
        query: /from `telegram_pending_actions`/,
        inspect: (sql) => expect(sql).toContain(`'${adminTelegramId}'`),
      },
    ]);
    expect(
      (await post(callback("confirm:AAAAAAAAQACAAAAAAAAAAw", adminTelegramId)))
        .status,
    ).toBe(200);
    expect(
      fixture.queries.some((query) => /^(?:insert|update)/.test(query)),
    ).toBe(false);
    fixture.done();
  });
});
