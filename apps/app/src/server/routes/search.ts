import { Hono } from "hono";
import { searchQuerySchema } from "@kataria-syntex/shared/search";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { searchWorkspaceData } from "../modules/search";
import type { AuthEnv } from "./auth-shared";

export const searchRoute = new Hono<AuthEnv>();
searchRoute.use("*", requireAuth);
searchRoute.get("/", async (c) => {
  const parsed = searchQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return apiError(c, "invalid_request", 400);
  return c.json(
    await searchWorkspaceData(getDb(c.env), c.get("profile"), parsed.data),
  );
});
