import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  normalizeLoginCode,
  parseAuthUser,
} from "@kataria-syntex/shared/auth-core";
import { APP_VERSION } from "../lib/app-version";
import {
  access,
  deviceOf,
  env,
  PEOPLE,
  tokenOf,
  world,
  type Person,
} from "../auth/test-world";
import { app } from "../index";

afterEach(() => mock.restore());

const GROUP = env.TELEGRAM_GROUP_ID;

function server() {
  const t = world();
  const sent: { chat: string; text: string }[] = [];
  const state = { telegramDown: false };
  spyOn(globalThis, "fetch").mockImplementation((async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.telegram.org") return t.answer(init?.body);
    const body = JSON.parse(String(init?.body)) as {
      chat_id: string;
      text: string;
    };
    sent.push({ chat: String(body.chat_id), text: body.text });
    if (state.telegramDown) return new Response("down", { status: 503 });
    return Response.json({ ok: true, result: { message_id: 1 } });
  }) as typeof fetch);
  spyOn(console, "error").mockImplementation(() => undefined);
  const pending: Promise<unknown>[] = [];
  const context = {
    waitUntil: (work: Promise<unknown>) => void pending.push(work),
    passThroughOnException: () => undefined,
    props: {},
  };
  const call = async (
    path: string,
    options: {
      as?: Person;
      method?: string;
      body?: unknown;
      device?: string;
    } = {},
  ) => {
    const response = await app.request(
      `http://localhost${path}`,
      {
        method: options.method ?? (options.body ? "POST" : "GET"),
        headers: {
          "Content-Type": "application/json",
          "X-App-Version": APP_VERSION,
          "X-Platform": "android",
          "X-Device-Fingerprint": options.device ?? "new-device-000000009",
          ...(options.as
            ? { Authorization: `Bearer ${tokenOf(options.as)}` }
            : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
      },
      env,
      context,
    );
    const json = (await response.json()) as Record<string, never>;
    await Promise.all(pending);
    return { status: response.status, json };
  };
  return { t, sent, state, call };
}

const id = (person: Person) => PEOPLE[person].id;
const input = {
  name: "Kiran",
  phone: "92222 22222",
  email: null,
  role: "staff",
  access: access({ orders: "view" }),
} as const;

describe("/api/users", () => {
  test("is for managers only", async () => {
    const { call } = server();
    expect((await call("/api/users")).status).toBe(401);
    expect((await call("/api/users", { as: "staff" })).status).toBe(403);
    expect(
      (await call("/api/users", { as: "staff", body: input })).status,
    ).toBe(403);
  });

  test("lists only the accounts the manager may change", async () => {
    const { call } = server();
    const names = async (as: Person) => {
      const { json } = await call("/api/users", { as });
      return (json.users as unknown as { name: string }[])
        .map((user) => user.name)
        .sort();
    };
    expect(await names("admin")).toEqual(["Ravi", "Sita"]);
    expect(await names("developer")).toEqual(["Anil", "Asha", "Ravi", "Sita"]);
  });

  test("adds, edits, blocks, unblocks and resets", async () => {
    const { call } = server();
    const added = await call("/api/users", { as: "admin", body: input });
    expect(added.status).toBe(200);
    const user = added.json.user as unknown as {
      id: string;
      phone: string;
      lastSeenAt: string | null;
    };
    expect(user).toMatchObject({ phone: "+919222222222", lastSeenAt: null });
    const { lastSeenAt: _lastSeenAt, ...profile } = user;
    expect(parseAuthUser(profile)).not.toBeNull();

    const edited = await call(`/api/users/${id("staff")}`, {
      as: "admin",
      method: "PUT",
      body: { ...input, name: "Ravi K", phone: PEOPLE.staff.phone },
    });
    expect(edited.json.user).toMatchObject({
      name: "Ravi K",
      access: { orders: "view" },
      lastSeenAt: "2026-01-01T00:00:00.000Z",
    });
    for (const [action, status] of [
      ["block", "disabled"],
      ["unblock", "active"],
    ]) {
      const changed = await call(`/api/users/${id("staff")}/${action}`, {
        as: "admin",
        method: "POST",
      });
      expect(changed.json.user).toMatchObject({ status });
    }
    expect(
      (
        await call(`/api/users/${id("staff")}/reset`, {
          as: "admin",
          method: "POST",
        })
      ).json,
    ).toEqual({ ok: true } as never);
  });

  test("answers 403 for a target out of reach and 409 with the reason", async () => {
    const { call } = server();
    for (const path of [
      `/api/users/${id("admin2")}/block`,
      `/api/users/${id("developer")}/code`,
      `/api/users/${id("admin")}/reset`,
    ]) {
      const refused = await call(path, { as: "admin", method: "POST" });
      expect(refused.status).toBe(403);
    }
    expect(
      (await call(`/api/users/${id("developer")}/devices`, { as: "admin" }))
        .status,
    ).toBe(403);
    expect(
      (
        await call("/api/users", {
          as: "admin",
          body: { ...input, role: "admin" },
        })
      ).status,
    ).toBe(403);
    expect(
      await call("/api/users", {
        as: "admin",
        body: { ...input, phone: PEOPLE.staff.phone },
      }),
    ).toEqual({
      status: 409,
      json: { error: "user_identifier_taken" } as never,
    });
    expect(
      (
        await call("/api/users", {
          as: "admin",
          body: { ...input, phone: null },
        })
      ).status,
    ).toBe(400);
  });

  test("shows a created code and sends it to Telegram too", async () => {
    const { call, sent, state } = server();
    const issued = await call(`/api/users/${id("staff")}/code`, {
      as: "admin",
      method: "POST",
    });
    const code = issued.json.code as unknown as string;
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    expect(sent.map((message) => message.chat)).toEqual([GROUP]);
    expect(normalizeLoginCode(sent[0].text)).toContain(code);
    expect(sent[0].text).toContain("Created by: Asha");
    state.telegramDown = true;
    expect(
      (
        await call(`/api/users/${id("staff2")}/code`, {
          as: "admin",
          method: "POST",
        })
      ).status,
    ).toBe(200);
  });

  test("lists and removes another person's devices", async () => {
    const { call } = server();
    const listed = await call(`/api/users/${id("staff")}/devices`, {
      as: "admin",
    });
    expect(listed.json.devices).toMatchObject([
      { id: deviceOf("staff"), label: "Ravi's phone", platform: "android" },
    ] as never);
    expect(
      (
        await call(`/api/users/${id("staff")}/devices/${deviceOf("staff")}`, {
          as: "admin",
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
    expect(
      (await call(`/api/users/${id("staff")}/devices`, { as: "admin" })).json
        .devices,
    ).toEqual([] as never);
  });
});

describe("code sign-in over HTTP", () => {
  const proof = () => ({
    requestId: crypto.randomUUID(),
    claimSecret: "A".repeat(43),
  });

  test("takes the code as typed, alerts on a new device and leaks nothing", async () => {
    const { call, sent } = server();
    const request = proof();
    const started = await call("/api/auth/login/start", {
      body: { ...request, identifier: PEOPLE.staff.phone },
    });
    const unknown = await call("/api/auth/login/start", {
      body: { ...proof(), identifier: "nobody@example.com" },
    });
    expect(Object.keys(started.json)).toEqual(Object.keys(unknown.json));
    expect(started.status).toBe(unknown.status);
    expect(sent).toHaveLength(1);
    const shown = /<code>(\w{4}-\w{4})<\/code>/.exec(sent[0].text)?.[1] ?? "";
    const claimed = await call("/api/auth/login/claim", {
      body: {
        ...request,
        ticket: started.json.ticket,
        code: ` ${shown.toLowerCase()} `,
      },
    });
    expect(claimed.status).toBe(200);
    expect(Object.keys(claimed.json).sort()).toEqual(["token", "user"]);
    expect(parseAuthUser(claimed.json.user)).toMatchObject({ role: "staff" });
    expect(sent.at(-1)?.text).toContain("New device signed in");
    expect(sent.at(-1)?.chat).toBe(GROUP);
  });

  test("keeps the developer's codes and alerts out of the group", async () => {
    const { call, sent } = server();
    for (let request = 0; request < 7; request++)
      await call("/api/auth/login/start", {
        body: { ...proof(), identifier: PEOPLE.developer.phone },
      });
    expect(sent).toHaveLength(6);
    expect(new Set(sent.map((message) => message.chat))).toEqual(
      new Set([env.TELEGRAM_ADMIN_ID ?? ""]),
    );
    expect(sent.at(-1)?.text).toContain("Too many sign-in code requests");
  });

  test.each(["12345678", "ABCDEFG", "ABCDEFGHJ", "ABCD1EFG"])(
    "rejects %s before any database work",
    async (code) => {
      const { call, t } = server();
      const response = await call("/api/auth/login/claim", {
        body: { ...proof(), ticket: "x", code },
      });
      expect(response.json).toEqual({ error: "invalid_request" } as never);
      expect(t.queries).toHaveLength(0);
    },
  );
});
