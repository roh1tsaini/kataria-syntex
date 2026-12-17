import { Hono } from "hono";
import { analysisQuerySchema } from "@kataria-syntex/shared/analysis";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { canReadAnalysis, readAnalysis } from "../modules/analysis";
import type { AuthEnv } from "./auth-shared";

export const analysisRoutes = new Hono<AuthEnv>();
analysisRoutes.use("*", requireAuth);

analysisRoutes.get("/", async (c) => {
  const profile = c.get("profile") ?? null;
  if (!canReadAnalysis(profile)) return apiError(c, "forbidden", 403);
  const query = analysisQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const { company, ...criteria } = query.data;
  return c.json(await readAnalysis(getDb(c.env), profile, company, criteria));
});
