import { Hono } from "hono";
import type { AuthEnv } from "./auth-shared";

export const authPublicRoute = new Hono<AuthEnv>();
authPublicRoute.get("/config", (c) =>
  c.json({
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY || null,
  }),
);
