import { Hono } from "hono";
import {
  overviewCriteriaSchema,
  overviewCursorSchema,
} from "@kataria-syntex/shared/overview";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readScopedCursor, registerScope } from "../lib/register-read";
import { readOverview } from "../modules/overview";
import type { AuthEnv } from "./auth-shared";

export const overviewRoute = new Hono<AuthEnv>();
overviewRoute.use("*", requireAuth);

overviewRoute.get("/", async (c) => {
  const query = overviewCriteriaSchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const scope = await registerScope(c.get("auth"), "overview", {
    company: query.data.company,
    q: query.data.q,
  });
  const cursor = readScopedCursor(
    c.req.query("cursor"),
    scope,
    overviewCursorSchema,
  );
  if (cursor === null || (cursor && cursor.lane !== query.data.lane)) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json(
    await readOverview(
      getDb(c.env),
      c.get("auth"),
      query.data,
      scope,
      cursor,
      c.get("profile"),
    ),
  );
});
