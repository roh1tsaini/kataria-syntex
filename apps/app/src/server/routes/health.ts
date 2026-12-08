import { Hono } from "hono";
import type { Env } from "../env";
import { APP_VERSION, MIN_APP_VERSION } from "../lib/app-version";
import { getDb } from "../lib/db";
import { users } from "../db/schema";
import { sha256Hex, timingSafeEqual } from "../lib/token";
import { consumeFastBudget } from "../lib/fast-budget";

export const healthRoute = new Hono<{ Bindings: Env }>();

healthRoute.get("/health", (c) => {
  return c.json({
    ok: true,
    service: "ks-biz-app",
    time: new Date().toISOString(),
    version: APP_VERSION,
    minVersion: MIN_APP_VERSION,
  });
});

healthRoute.get("/health/ready", async (c) => {
  // Per-client fast budget first: probing past the budget answers with the
  // same unauthorized shape without hashing or comparing the token. Without a
  // client address every probe would share one bucket, so a bounded user agent
  // keeps separate callers apart. The address wins wherever Cloudflare sets it.
  const client =
    c.req.header("cf-connecting-ip") ??
    `no-ip:${(c.req.header("user-agent") ?? "unknown").slice(0, 80)}`;
  if (!consumeFastBudget(`health-ready:${client}`, 30, 60_000)) {
    return c.json({ error: "unauthorized" }, 401);
  }
  const configured = c.env?.STATUS_PROBE_TOKEN;
  const authorization = c.req.header("Authorization") ?? "";
  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  if (!configured || !match || authorization.length > 1024) {
    return c.json({ error: "unauthorized" }, 401);
  }
  const [expected, supplied] = await Promise.all([
    sha256Hex(configured),
    sha256Hex(match[1]),
  ]);
  if (!timingSafeEqual(expected, supplied)) {
    return c.json({ error: "unauthorized" }, 401);
  }

  let ready = false;
  try {
    await getDb(c.env).select({ id: users.id }).from(users).limit(1);
    ready = true;
  } catch {
    // Do not expose connection details or database errors to the caller.
  }
  return c.json(
    { ready, checkedAt: new Date().toISOString() },
    ready ? 200 : 503,
  );
});
