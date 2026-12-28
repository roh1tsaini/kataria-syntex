import { Hono } from "hono";
import { historyQuerySchema } from "@kataria-syntex/shared/history";
import { requireManager } from "../auth/access";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { HistoryCursorError, listHistory } from "../modules/history";
import type { AuthEnv } from "./auth-shared";

export const historyRoute = new Hono<AuthEnv>();
historyRoute.use("*", requireAuth);
historyRoute.onError((error, c) => {
  if (error instanceof HistoryCursorError)
    return apiError(c, "invalid_request", 400);
  throw error;
});

historyRoute.get("/", requireManager, async (c) => {
  const query = historyQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  return c.json(await listHistory(getDb(c.env), query.data));
});
