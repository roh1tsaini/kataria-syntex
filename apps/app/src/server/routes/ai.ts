/** Settings, AI connections, and the page where an AI app is let in. */
import { Hono } from "hono";
import { uuid } from "zod";
import {
  aiConnectionNameSchema,
  aiConnectSchema,
  aiSignInSchema,
  aiSwitchSchema,
  type AiCode,
  type AiOverview,
  type AiSignInRequest,
} from "@kataria-syntex/shared/ai-connections";
import {
  AiConnectionError,
  aiEnabled,
  approveAiSignIn,
  createAiConnection,
  listAiConnections,
  readSignIn,
  removeAiConnection,
  renewAiCode,
  setAiConnectionOn,
  setAiEnabled,
  signInRedirect,
} from "../ai/connections";
import { allowedRedirect, isLoopback } from "../ai/clients";
import { requireManager } from "../auth/access";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { requestOrigin } from "../lib/csrf";
import { getDb, type Database } from "../lib/db";
import { consumeBudgetsStrict } from "../lib/rate-limit";
import { sha256Hex } from "../lib/token";
import { readJson } from "../lib/validate";
import { clientIp, type AuthEnv } from "./auth-shared";
import { MCP_PATH } from "./mcp";

const TEN_MINUTES = 10 * 60_000;
const address = (url: string) => `${requestOrigin(url)}${MCP_PATH}`;

async function overview(db: Database, url: string): Promise<AiOverview> {
  const [on, connections] = await Promise.all([
    aiEnabled(db),
    listAiConnections(db),
  ]);
  return { on, address: address(url), connections };
}

export const aiRoute = new Hono<AuthEnv>();
aiRoute.onError((error, c) => {
  if (error instanceof AiConnectionError)
    return apiError(c, error.code, error.code === "not_found" ? 404 : 400);
  throw error;
});

// Open to anyone: the one-time code is what lets an app in.
aiRoute.get("/connect", async (c) => {
  const request = aiSignInSchema.safeParse(c.req.query());
  if (!request.success) return apiError(c, "invalid_request");
  const client = await readSignIn(
    c.env.TOTP_ENCRYPTION_KEY,
    request.data,
    address(c.req.url),
  );
  const back = allowedRedirect(request.data.redirect_uri);
  if (!client || !back) return apiError(c, "invalid_request");
  return c.json({
    app: client.name,
    site: back.host || back.protocol.slice(0, -1),
    local: isLoopback(back),
    cancel: signInRedirect(request.data, requestOrigin(c.req.url), {
      error: "access_denied",
    }),
  } satisfies AiSignInRequest);
});

aiRoute.post("/connect", async (c) => {
  const body = await readJson(c.req, aiConnectSchema);
  if (!body) return apiError(c, "invalid_request");
  const db = getDb(c.env);
  if (
    !(await consumeBudgetsStrict(db, [
      {
        key: `ai-code:${await sha256Hex(clientIp(c))}`,
        max: 10,
        windowMs: TEN_MINUTES,
      },
    ]))
  )
    return apiError(c, "rate_limited", 429);
  const { code, ...request } = body;
  const client = await readSignIn(
    c.env.TOTP_ENCRYPTION_KEY,
    request,
    address(c.req.url),
  );
  if (!client || !allowedRedirect(request.redirect_uri))
    return apiError(c, "invalid_request");
  if (!(await aiEnabled(db))) return apiError(c, "ai_connections_off", 403);
  const grant = await approveAiSignIn(
    db,
    c.env.TOTP_ENCRYPTION_KEY,
    request,
    code,
    client.name,
  );
  return c.json({
    redirect: signInRedirect(request, requestOrigin(c.req.url), {
      code: grant,
    }),
  });
});

aiRoute.use("*", requireAuth, requireManager);

aiRoute.get("/", async (c) => c.json(await overview(getDb(c.env), c.req.url)));

aiRoute.put("/", async (c) => {
  const body = await readJson(c.req, aiSwitchSchema);
  if (!body) return apiError(c, "invalid_request");
  const db = getDb(c.env);
  await setAiEnabled(db, c.get("auth"), body.on);
  return c.json(await overview(db, c.req.url));
});

aiRoute.post("/connections", async (c) => {
  const body = await readJson(c.req, aiConnectionNameSchema);
  if (!body) return apiError(c, "invalid_request");
  const issued = await createAiConnection(
    getDb(c.env),
    c.get("auth"),
    c.env.TOTP_ENCRYPTION_KEY,
    body.name,
  );
  return c.json(
    { ...issued, address: address(c.req.url) } satisfies AiCode,
    201,
  );
});

const connectionId = (value: string) => {
  const parsed = uuid().toLowerCase().safeParse(value);
  if (!parsed.success) throw new AiConnectionError("not_found");
  return parsed.data;
};

aiRoute.post("/connections/:id/code", async (c) => {
  const issued = await renewAiCode(
    getDb(c.env),
    c.get("auth"),
    c.env.TOTP_ENCRYPTION_KEY,
    connectionId(c.req.param("id")),
  );
  return c.json({ ...issued, address: address(c.req.url) } satisfies AiCode);
});

aiRoute.put("/connections/:id", async (c) => {
  const id = connectionId(c.req.param("id"));
  const body = await readJson(c.req, aiSwitchSchema);
  if (!body) return apiError(c, "invalid_request");
  const db = getDb(c.env);
  await setAiConnectionOn(db, c.get("auth"), id, body.on);
  return c.json(await overview(db, c.req.url));
});

aiRoute.delete("/connections/:id", async (c) => {
  const db = getDb(c.env);
  await removeAiConnection(db, c.get("auth"), connectionId(c.req.param("id")));
  return c.json(await overview(db, c.req.url));
});
