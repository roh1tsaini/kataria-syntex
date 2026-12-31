/**
 * AI connections in local Dev mode: Settings and the Connect page work, held
 * in memory. No AI app can connect here. Never imported by production builds.
 */
import { Hono } from "hono";
import {
  aiConnectionNameSchema,
  aiConnectSchema,
  aiSignInSchema,
  aiSwitchSchema,
  type AiCode,
  type AiConnection,
  type AiOverview,
} from "@kataria-syntex/shared/ai-connections";
import type { HistoryAction } from "@kataria-syntex/shared/history";
import type { DevChange } from "./history.ts";

/** The one code every Dev mode connection takes. */
export const DEV_AI_CODE = "ABCD-EFGH-JKMN";

export function devAiApi(
  createdBy: () => string,
  record: (changes: DevChange[]) => void,
) {
  const app = new Hono();
  let on = false;
  const connections: AiConnection[] = [];
  const address = (url: string) => `${new URL(url).origin}/mcp`;
  const overview = (url: string): AiOverview => ({
    on,
    address: address(url),
    connections,
  });
  const log = (action: HistoryAction, title: string, to?: [string, string]) =>
    record([
      {
        area: "ai",
        action,
        title,
        changes: to ? [{ field: to[0], before: null, after: to[1] }] : [],
      },
    ]);
  const code = (item: AiConnection, url: string): AiCode => ({
    id: item.id,
    name: item.name,
    code: DEV_AI_CODE,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    address: address(url),
  });
  const find = (id: string) => connections.find((item) => item.id === id);

  app.get("/connect", (c) => {
    const request = aiSignInSchema.safeParse(c.req.query());
    if (!request.success) return c.json({ error: "invalid_request" }, 400);
    const back = new URL(request.data.redirect_uri);
    const cancel = new URL(back);
    cancel.searchParams.set("error", "access_denied");
    return c.json({
      app: "Claude",
      site: back.host,
      local: back.hostname === "localhost",
      cancel: cancel.href,
    });
  });
  app.post("/connect", async (c) => {
    const body = aiConnectSchema.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    if (!on) return c.json({ error: "ai_connections_off" }, 403);
    const waiting = connections.find((item) => item.state === "waiting");
    if (!waiting || body.data.code !== DEV_AI_CODE)
      return c.json({ error: "invalid_code" }, 400);
    Object.assign(waiting, { state: "connected", app: "Claude" });
    const redirect = new URL(body.data.redirect_uri);
    redirect.searchParams.set("code", "dev-grant");
    return c.json({ redirect: redirect.href });
  });
  app.get("/", (c) => c.json(overview(c.req.url)));
  app.put("/", async (c) => {
    const body = aiSwitchSchema.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    on = body.data.on;
    log("edited", "AI connections", ["Access", on ? "On" : "Off"]);
    return c.json(overview(c.req.url));
  });
  app.post("/connections", async (c) => {
    const body = aiConnectionNameSchema.safeParse(await c.req.json());
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const item: AiConnection = {
      id: crypto.randomUUID(),
      name: body.data.name,
      on: true,
      state: "waiting",
      app: null,
      createdBy: createdBy(),
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    };
    connections.push(item);
    log("added", `AI connection ${item.name}`);
    return c.json(code(item, c.req.url), 201);
  });
  app.post("/connections/:id/code", (c) => {
    const item = find(c.req.param("id"));
    if (!item) return c.json({ error: "not_found" }, 404);
    Object.assign(item, { state: "waiting", app: null });
    log("edited", `AI connection ${item.name}`, [
      "Connection code",
      "New code",
    ]);
    return c.json(code(item, c.req.url));
  });
  app.put("/connections/:id", async (c) => {
    const item = find(c.req.param("id"));
    const body = aiSwitchSchema.safeParse(await c.req.json());
    if (!item) return c.json({ error: "not_found" }, 404);
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    item.on = body.data.on;
    log("edited", `AI connection ${item.name}`, [
      "Access",
      item.on ? "On" : "Off",
    ]);
    return c.json(overview(c.req.url));
  });
  app.delete("/connections/:id", (c) => {
    const item = find(c.req.param("id"));
    if (!item) return c.json({ error: "not_found" }, 404);
    connections.splice(connections.indexOf(item), 1);
    log("deleted", `AI connection ${item.name}`);
    return c.json(overview(c.req.url));
  });
  return app;
}
