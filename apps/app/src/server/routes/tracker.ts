import { Hono } from "hono";
import {
  trackerCursorSchema,
  trackerQuerySchema,
} from "@kataria-syntex/shared/job-work-flow";
import { requireView } from "../auth/access";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readScopedCursor, registerScope } from "../lib/register-read";
import { readTracker } from "../modules/job-work-flow";
import type { AuthEnv } from "./auth-shared";

export const trackerRoute = new Hono<AuthEnv>();
trackerRoute.use("*", requireAuth);

trackerRoute.get("/", requireView("tracker"), async (c) => {
  const query = trackerQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const { cursor: rawCursor, ...criteria } = query.data;
  const scope = await registerScope(c.get("auth"), "tracker", criteria);
  const cursor = readScopedCursor(rawCursor, scope, trackerCursorSchema);
  if (cursor === null) return apiError(c, "invalid_request", 400);
  return c.json(await readTracker(getDb(c.env), criteria, scope, cursor));
});
