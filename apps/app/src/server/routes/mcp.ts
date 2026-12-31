/**
 * The addresses an AI app talks to: `/mcp` itself, and the OAuth steps that
 * give it a token. They stand outside `/api`, because an AI app sends neither
 * the app's version nor a person's session.
 */
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { registerClient } from "../ai/clients";
import {
  readAiAccess,
  redeemGrant,
  refreshTokens,
  type TokenResult,
} from "../ai/connections";
import { requestOrigin } from "../lib/csrf";
import { getDb } from "../lib/db";
import { consumeFastBudget } from "../lib/fast-budget";
import { answerMcp } from "../mcp/protocol";
import { afterResponse, clientIp, type AuthEnv } from "./auth-shared";

export const MCP_PATH = "/mcp";
const RESOURCE_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;
const SCOPE = "masters";
const MINUTE = 60_000;
const MAX_BYTES = 128 * 1024;

type Ctx = Context<AuthEnv>;

export const mcpRoute = new Hono<AuthEnv>();

mcpRoute.use("*", async (c, next) => {
  // No website may drive these from a visitor's browser.
  const origin = c.req.header("origin");
  if (origin && origin !== requestOrigin(c.req.url))
    return c.json({ error: "forbidden" }, 403);
  await next();
  if (!c.res.headers.has("Cache-Control"))
    c.header("Cache-Control", "no-store");
});
mcpRoute.use(
  "*",
  bodyLimit({
    maxSize: MAX_BYTES,
    onError: (c) => c.json({ error: "invalid_request" }, 413),
  }),
);

const tooMany = (c: Ctx) => {
  c.header("Retry-After", "60");
  return c.json({ error: "rate_limited" }, 429);
};
/** One address trying over and over, before any database work. */
const calm = (c: Ctx, what: string, max: number) =>
  consumeFastBudget(`ai-${what}:${clientIp(c)}`, max, MINUTE);

// ── What an app reads to find its way in ────────────────────────────────────

const resource = (c: Ctx) => {
  const origin = requestOrigin(c.req.url);
  c.header("Cache-Control", "public, max-age=3600");
  return c.json({
    resource: `${origin}${MCP_PATH}`,
    resource_name: "threads.",
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
  });
};
mcpRoute.get("/.well-known/oauth-protected-resource", resource);
mcpRoute.get(RESOURCE_PATH, resource);

mcpRoute.get("/.well-known/oauth-authorization-server", (c) => {
  const origin = requestOrigin(c.req.url);
  c.header("Cache-Control", "public, max-age=3600");
  return c.json({
    issuer: origin,
    authorization_endpoint: `${origin}/connect-ai`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    scopes_supported: [SCOPE],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  });
});

mcpRoute.post("/oauth/register", async (c) => {
  if (!calm(c, "register", 20)) return tooMany(c);
  const client = await registerClient(
    c.env.TOTP_ENCRYPTION_KEY,
    await c.req.json().catch(() => null),
  );
  return client
    ? c.json(client, 201)
    : c.json({ error: "invalid_redirect_uri" }, 400);
});

mcpRoute.post("/oauth/token", async (c) => {
  if (!calm(c, "token", 60)) return tooMany(c);
  const form = await c.req.parseBody().catch(() => ({}));
  const field = (name: string) => {
    const value = (form as Record<string, unknown>)[name];
    return typeof value === "string" && value.length <= 4_000 ? value : "";
  };
  const clientId = field("client_id");
  let result: TokenResult | null = null;
  if (clientId && field("grant_type") === "authorization_code")
    result = await redeemGrant(getDb(c.env), {
      code: field("code"),
      clientId,
      redirect: field("redirect_uri"),
      verifier: field("code_verifier"),
    });
  else if (clientId && field("grant_type") === "refresh_token")
    result = await refreshTokens(getDb(c.env), {
      token: field("refresh_token"),
      clientId,
    });
  else
    return c.json(
      { error: clientId ? "unsupported_grant_type" : "invalid_client" },
      400,
    );
  if ("access_token" in result) return c.json(result);
  return c.json(result, result.error === "invalid_grant" ? 400 : 503);
});

// ── The connection itself ───────────────────────────────────────────────────

mcpRoute.post(MCP_PATH, async (c) => {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(
    c.req.header("authorization") ?? "",
  )?.[1];
  const signIn = (error?: string) => {
    c.header(
      "WWW-Authenticate",
      `Bearer ${error ? `error="${error}", ` : ""}resource_metadata="${requestOrigin(c.req.url)}${RESOURCE_PATH}", scope="${SCOPE}"`,
    );
    return c.json({ error: "unauthorized" }, 401);
  };
  if (!token) return signIn();
  if (!calm(c, "call", 600)) return tooMany(c);
  const db = getDb(c.env);
  const access = await readAiAccess(db, token);
  if (access === "unknown") return signIn("invalid_token");
  if (access === "off")
    return c.json(
      {
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message:
            "This AI connection is switched off in the app's Settings, under AI connections.",
        },
      },
      403,
    );
  if (!consumeFastBudget(`ai-actor:${access.actor.connectionId}`, 240, MINUTE))
    return tooMany(c);
  afterResponse(
    c,
    access.seen().catch(() => undefined),
  );
  const { status, body } = await answerMcp(
    await c.req.json().catch(() => null),
    (name) => c.req.header(name),
    { db, actor: access.actor, secret: c.env.TOTP_ENCRYPTION_KEY },
  );
  return body ? c.json(body, status) : c.body(null, 202);
});
mcpRoute.all(MCP_PATH, (c) => {
  c.header("Allow", "POST");
  return c.json({ error: "method_not_allowed" }, 405);
});
