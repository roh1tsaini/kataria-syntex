/** An AI app's whole way in, over the real routes on the SQLite test database. */
import { afterAll, beforeEach, expect, spyOn, test } from "bun:test";
import type { AiCode, AiOverview } from "@kataria-syntex/shared/ai-connections";
import { env, tokenOf, world, type Person } from "../auth/test-world";
import { app } from "../index";
import { APP_VERSION } from "../lib/app-version";
import type { TestTidb } from "../lib/test-tidb";
import { PROTOCOL_VERSION } from "./protocol";

const ORIGIN = "https://threads.example";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "v".repeat(50);

let t: TestTidb;
const realFetch = globalThis.fetch;
const fetchSpy = spyOn(globalThis, "fetch");
afterAll(() => fetchSpy.mockRestore());

let visitor = 0;
beforeEach(() => {
  t = world();
  visitor += 1;
  fetchSpy.mockImplementation(((url: string | URL | Request, init) =>
    String(url instanceof Request ? url.url : url).includes(
      "database.example.invalid",
    )
      ? t.answer(init?.body)
      : realFetch(url, init)) as typeof fetch);
});

type Sent = {
  method?: string;
  as?: Person;
  token?: string;
  body?: unknown;
  form?: Record<string, string>;
  headers?: Record<string, string>;
};
async function call(path: string, sent: Sent = {}) {
  const headers = new Headers({
    "X-App-Version": APP_VERSION,
    "cf-connecting-ip": `10.0.0.${visitor}`,
    ...sent.headers,
  });
  if (sent.as) headers.set("Authorization", `Bearer ${tokenOf(sent.as)}`);
  if (sent.token) headers.set("Authorization", `Bearer ${sent.token}`);
  let body: BodyInit | undefined;
  if (sent.form) body = new URLSearchParams(sent.form);
  else if (sent.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(sent.body);
  }
  const response = await app.request(
    `${ORIGIN}${path}`,
    { method: sent.method ?? (body ? "POST" : "GET"), headers, body },
    env,
  );
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    json: (text ? JSON.parse(text) : null) as any,
  };
}

async function challenge(verifier: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return Buffer.from(digest).toString("base64url");
}

async function register(redirect = CALLBACK) {
  const { json } = await call("/oauth/register", {
    body: { client_name: "Claude", redirect_uris: [redirect] },
  });
  return json.client_id as string;
}

async function newConnection(name = "Rohit's Claude") {
  await call("/api/ai", { as: "developer", method: "PUT", body: { on: true } });
  const { json } = await call("/api/ai/connections", {
    as: "developer",
    body: { name },
  });
  return json as AiCode;
}

const signIn = async (clientId: string, redirect = CALLBACK) => ({
  response_type: "code",
  client_id: clientId,
  redirect_uri: redirect,
  code_challenge: await challenge(VERIFIER),
  code_challenge_method: "S256",
  state: "s1",
  resource: `${ORIGIN}/mcp`,
});

async function connect(name?: string) {
  const issued = await newConnection(name);
  const clientId = await register();
  const approved = await call("/api/ai/connect", {
    body: { ...(await signIn(clientId)), code: issued.code.toLowerCase() },
  });
  const back = new URL(approved.json.redirect);
  const redeem = (verifier = VERIFIER) =>
    call("/oauth/token", {
      form: {
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: CALLBACK,
        code: back.searchParams.get("code") ?? "",
        code_verifier: verifier,
      },
    });
  return { issued, clientId, back, redeem };
}

async function connected(name?: string) {
  const way = await connect(name);
  const { json } = await way.redeem();
  return { ...way, token: json.access_token, refresh: json.refresh_token };
}

const refresh = (clientId: string, token: string) =>
  call("/oauth/token", {
    form: {
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: token,
    },
  });

function rpc(
  token: string,
  method: string,
  params: object = {},
  version = PROTOCOL_VERSION,
) {
  const name = "name" in params ? String(params.name) : undefined;
  return call("/mcp", {
    token,
    headers: {
      "MCP-Protocol-Version": version,
      "Mcp-Method": method,
      ...(name ? { "Mcp-Name": name } : {}),
    },
    body: {
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    },
  });
}

async function tool(token: string, name: string, input: object) {
  const { json } = await rpc(token, "tools/call", { name, arguments: input });
  const { isError, content, structuredContent } = json.result;
  // One copy only: a second one would cost the AI twice.
  expect(structuredContent).toBeUndefined();
  const text = content[0].text as string;
  return { isError, text, data: isError ? null : JSON.parse(text) };
}

test("AI connections are off until a manager turns them on, and only managers may", async () => {
  const before = await call("/api/ai", { as: "admin" });
  expect(before.json).toEqual({
    on: false,
    address: `${ORIGIN}/mcp`,
    connections: [],
  } satisfies AiOverview);
  expect((await call("/api/ai", { as: "staff" })).status).toBe(403);
  expect((await call("/api/ai")).status).toBe(401);
  const issued = await newConnection();
  expect(issued.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const { json } = await call("/api/ai", { as: "admin" });
  expect(json.connections[0]).toMatchObject({
    name: "Rohit's Claude",
    on: true,
    state: "waiting",
    createdBy: "Rohit",
  });
  expect(JSON.stringify(json)).not.toContain(issued.code);
});

test("an app finds its way in from a refused call", async () => {
  const refused = await call("/mcp", { body: {} });
  expect(refused.status).toBe(401);
  const pointer = /resource_metadata="([^"]+)"/.exec(
    refused.headers.get("WWW-Authenticate") ?? "",
  )?.[1];
  const resource = await call(new URL(pointer ?? "").pathname);
  expect(resource.json.resource).toBe(`${ORIGIN}/mcp`);
  const server = await call("/.well-known/oauth-authorization-server");
  expect(server.json).toMatchObject({
    issuer: resource.json.authorization_servers[0],
    authorization_endpoint: `${ORIGIN}/connect-ai`,
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  });
});

test("the code works once, for the app that asked, with its own proof", async () => {
  const { issued, clientId, back, redeem } = await connect();
  expect(back.origin + back.pathname).toBe(CALLBACK);
  expect(back.searchParams.get("state")).toBe("s1");
  expect(back.searchParams.get("iss")).toBe(ORIGIN);
  const again = await call("/api/ai/connect", {
    body: { ...(await signIn(clientId)), code: issued.code },
  });
  expect(again.json.error).toBe("invalid_code");
  expect((await redeem("w".repeat(50))).json.error).toBe("invalid_grant");
  // A wrong proof spends the grant, so the right one is too late.
  expect((await redeem()).json.error).toBe("invalid_grant");
});

test("only the address an app registered gets the answer", async () => {
  await newConnection();
  const clientId = await register();
  const elsewhere = await signIn(clientId, "https://evil.example/callback");
  const query = new URLSearchParams(elsewhere).toString();
  expect((await call(`/api/ai/connect?${query}`)).status).toBe(400);
  const forged = await signIn(`${clientId.slice(0, -1)}0`);
  expect(
    (await call(`/api/ai/connect?${new URLSearchParams(forged)}`)).status,
  ).toBe(400);
  for (const uri of ["http://evil.example/x", "javascript:alert(1)", "data:x"])
    expect(
      (await call("/oauth/register", { body: { redirect_uris: [uri] } }))
        .status,
    ).toBe(400);
  // An app on this computer listens on whichever port is free.
  const local = await register("http://localhost:3118/callback");
  const info = await call(
    `/api/ai/connect?${new URLSearchParams(await signIn(local, "http://localhost:4000/callback"))}`,
  );
  expect(info.json).toMatchObject({ app: "Claude", local: true });
});

test("wrong codes run out", async () => {
  await newConnection();
  const request = await signIn(await register());
  let last = 0;
  for (let i = 0; i < 11; i++)
    last = (
      await call("/api/ai/connect", {
        body: { ...request, code: "AAAA-AAAA-AAAA" },
      })
    ).status;
  expect(last).toBe(429);
});

test("tokens turn over, and an old one used late ends the connection", async () => {
  const { clientId, token, refresh: first } = await connected();
  const second = await refresh(clientId, first);
  expect(second.status).toBe(200);
  expect((await rpc(token, "tools/list")).status).toBe(401);
  expect((await rpc(second.json.access_token, "tools/list")).status).toBe(200);
  // The answer was lost: asking again at once is fine.
  const retried = await refresh(clientId, first);
  expect(retried.status).toBe(200);
  t.sqlite.exec(
    `update ai_connections set refreshed_at = '${new Date(Date.now() - 600_000).toISOString()}'`,
  );
  expect((await refresh(clientId, first)).json.error).toBe("invalid_grant");
  expect((await refresh(clientId, retried.json.refresh_token)).json.error).toBe(
    "invalid_grant",
  );
});

test("switching off pauses, a new code or removal ends", async () => {
  const { issued, token, clientId, refresh: kept } = await connected();
  const path = `/api/ai/connections/${issued.id}`;
  const put = (url: string, on: boolean) =>
    call(url, { as: "admin", method: "PUT", body: { on } });
  await put(path, false);
  expect((await rpc(token, "tools/list")).status).toBe(403);
  expect((await refresh(clientId, kept)).status).toBe(503);
  await put(path, true);
  await put("/api/ai", false);
  expect((await rpc(token, "tools/list")).status).toBe(403);
  await put("/api/ai", true);
  expect((await rpc(token, "tools/list")).status).toBe(200);
  await call(`${path}/code`, { as: "admin", method: "POST" });
  expect((await rpc(token, "tools/list")).status).toBe(401);
  await call(path, { as: "admin", method: "DELETE" });
  expect((await call("/api/ai", { as: "admin" })).json.connections).toEqual([]);
  const logs = await call("/api/history?area=ai", { as: "admin" });
  expect(
    logs.json.items.map((item: { action: string }) => item.action),
  ).toContain("deleted");
});

test("an AI token opens nothing but /mcp, and a person's token does not open it", async () => {
  const { token } = await connected();
  expect((await call("/api/masters/party", { token })).status).toBe(401);
  expect((await rpc(tokenOf("developer"), "tools/list")).status).toBe(401);
});

test("speaks the current protocol only", async () => {
  const { token } = await connected();
  const found = await rpc(token, "server/discover");
  expect(found.json.result).toMatchObject({
    resultType: "complete",
    supportedVersions: [PROTOCOL_VERSION],
    capabilities: { tools: {}, prompts: {} },
  });
  expect(found.json.result.instructions).toContain("clear yes");
  const old = await rpc(token, "tools/list", {}, "2025-11-25");
  expect(old.status).toBe(400);
  expect(old.json.error).toMatchObject({
    code: -32022,
    data: { supported: [PROTOCOL_VERSION] },
  });
  expect((await rpc(token, "nothing/here")).status).toBe(404);
  const { json } = await rpc(token, "tools/list");
  expect(json.result.tools).toHaveLength(9);
  for (const item of json.result.tools) {
    expect(item.run).toBeUndefined();
    expect(item.inputSchema.type).toBe("object");
  }
  const mismatch = await call("/mcp", {
    token,
    headers: {
      "MCP-Protocol-Version": PROTOCOL_VERSION,
      "Mcp-Method": "tools/list",
    },
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "delete_master",
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    },
  });
  expect(mismatch.json.error.code).toBe(-32020);
  expect(
    (
      await call("/mcp", {
        token,
        body: {},
        headers: { Origin: "https://evil.example" },
      })
    ).status,
  ).toBe(403);
  const prompt = await rpc(token, "prompts/get", {
    name: "tidy_masters",
    arguments: { kind: "party" },
  });
  expect(prompt.json.result.messages[0].content.text).toContain("party");
});

test("adds, changes, deletes and restores a party under the AI's name", async () => {
  const { token } = await connected();
  const added = await tool(token, "create_masters", {
    kind: "party",
    records: [
      {
        name: "Shah Textiles",
        phone: "98765 43210",
        addresses: [{ address: "Ring Road, Surat" }],
      },
      { name: "Mill", gst_number: "BAD" },
      { name: "shah  textiles" },
    ],
  });
  // One wrong record never holds back a right one, and each says why.
  expect(added.data.added).toEqual(["Shah Textiles"]);
  expect(added.data.refused[0].why).toContain("gst_number");
  expect(added.data.refused[1].why).toContain("already has that name");

  const list = await tool(token, "list_masters", {
    kind: "party",
    search: "shah",
  });
  expect(list.data).toEqual({
    columns: ["name", "phone", "addresses"],
    rows: [["Shah Textiles", "+91 98765 43210", ["Ring Road, Surat"]]],
    matching: 1,
  });
  const one = { kind: "party", name: "Shah Textiles" };
  const read = (await tool(token, "get_master", one)).data;
  expect(read).toMatchObject({
    used_in: "nothing",
    added_by: "AI · Rohit's Claude",
  });
  await Bun.sleep(2);
  const changed = await tool(token, "update_master", {
    ...one,
    version: read.version,
    changes: { gst_number: "24ABCDE1234F1Z5" },
  });
  expect(changed.data.saved).toBe("Shah Textiles");
  // What was not sent stays as it was, the address and its id included.
  expect((await tool(token, "get_master", one)).data).toMatchObject({
    phone: "+91 98765 43210",
    addresses: read.addresses,
    gst_number: "24ABCDE1234F1Z5",
    version: changed.data.version,
  });
  const stale = await tool(token, "update_master", {
    ...one,
    version: read.version,
    changes: { name: "Other" },
  });
  expect(stale.text).toContain("someone changed this record");

  const guessed = await tool(token, "delete_master", {
    ...one,
    confirm_token: "yes",
  });
  expect(guessed.isError).toBe(true);
  const preview = (await tool(token, "preview_delete_master", one)).data;
  expect(preview.will_delete.name).toBe("Shah Textiles");
  const later = preview.confirm_token.replace(/^[^.]+/, "zzzzzzzz");
  expect(
    (await tool(token, "delete_master", { ...one, confirm_token: later }))
      .isError,
  ).toBe(true);
  const gone = await tool(token, "delete_master", {
    ...one,
    confirm_token: preview.confirm_token,
  });
  expect(gone.isError).toBe(false);
  const bin = await tool(token, "list_deleted_masters", { kind: "party" });
  expect(bin.data.rows[0]).toEqual([
    "Shah Textiles",
    gone.data.restore_id,
    expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/),
    "AI · Rohit's Claude",
  ]);
  const restored = await tool(token, "restore_master", {
    kind: "party",
    id: gone.data.restore_id,
  });
  expect(restored.data).toEqual({ restored: "Shah Textiles" });
  // The go-ahead belonged to the record as it was, so it is spent.
  const reused = await tool(token, "delete_master", {
    ...one,
    confirm_token: preview.confirm_token,
  });
  expect(reused.isError).toBe(true);

  const logs = await call("/api/history?area=masters", { as: "admin" });
  expect(
    logs.json.items.map((item: { actorName: string }) => item.actorName),
  ).toEqual(Array(4).fill("AI · Rohit's Claude"));
  const seen = await call(`/api/masters/party/${gone.data.restore_id}`, {
    as: "developer",
  });
  expect(seen.json.record.activity.updatedBy).toBe("AI · Rohit's Claude");
  const changes = await tool(token, "list_master_changes", {});
  expect(changes.data.rows.map((row: string[]) => row[2])).toEqual(
    expect.arrayContaining(["added", "edited", "deleted", "restored"]),
  );
});

test("a go-ahead for one record, or another connection, deletes nothing else", async () => {
  const { token } = await connected();
  await tool(token, "create_masters", {
    kind: "color",
    records: [{ name: "Red" }, { name: "Blue" }],
  });
  const { confirm_token } = (
    await tool(token, "preview_delete_master", { kind: "color", name: "Red" })
  ).data;
  const wrong = await tool(token, "delete_master", {
    kind: "color",
    name: "Blue",
    confirm_token,
  });
  expect(wrong.isError).toBe(true);
  const other = await connected("Asha's Claude");
  const borrowed = await tool(other.token, "delete_master", {
    kind: "color",
    name: "Red",
    confirm_token,
  });
  expect(borrowed.isError).toBe(true);
});

test("a long list reads in pages, each record once", async () => {
  const { token } = await connected();
  const all = Array.from(
    { length: 120 },
    (_, index) => `Color ${String(index).padStart(3, "0")}`,
  );
  for (let from = 0; from < all.length; from += 25)
    await tool(token, "create_masters", {
      kind: "color",
      records: all.slice(from, from + 25).map((name) => ({ name })),
    });
  const seen: string[] = [];
  let after: string | undefined;
  do {
    const { data } = await tool(token, "list_masters", {
      kind: "color",
      ...(after === undefined ? {} : { after }),
    });
    expect(data.columns).toEqual(["name"]);
    seen.push(...data.rows.map((row: string[]) => row[0]));
    after = data.next;
  } while (after !== undefined);
  expect(seen).toEqual(all);
});

test("a wrong field is explained, and nothing is saved", async () => {
  const { token } = await connected();
  const field = await tool(token, "create_masters", {
    kind: "color",
    records: [{ name: "Red", phone: "9876543210" }],
  });
  expect(field.isError).toBe(true);
  expect(field.text).toContain("has no phone");
  const missing = await tool(token, "get_master", {
    kind: "color",
    name: "Red",
  });
  expect(missing.text).toContain("list_masters");
});

test("what an AI reads before its first call stays small", async () => {
  const { token } = await connected();
  const { json: found } = await rpc(token, "server/discover");
  const { json: list } = await rpc(token, "tools/list");
  const read =
    found.result.instructions.length +
    list.result.tools.reduce(
      (sum: number, item: { description: string; inputSchema: object }) =>
        sum + item.description.length + JSON.stringify(item.inputSchema).length,
      0,
    );
  // About 1,500 tokens. A new area of the app may raise it on purpose.
  expect(read).toBeLessThan(6_000);
});
