import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";

import { qualities } from "../db/schema";
import { requireView } from "../auth/access";
import { requireAuth } from "../auth/session";
import { getDb } from "../lib/db";
import type { AuthEnv } from "./auth-shared";

export const qualitiesRoute = new Hono<AuthEnv>();
qualitiesRoute.use("*", requireAuth);
/** The denier/quality list, alphabetical: every operation form's quality picker. */
qualitiesRoute.get(
  "/",
  requireView(
    "orders",
    "job_work",
    "challans",
    "tracker",
    "color_recipes",
    "masters",
  ),
  async (c) => {
    const db = getDb(c.env);
    const rows = await db
      .select({ id: qualities.id, name: qualities.name })
      .from(qualities)
      .where(isNull(qualities.deletedAt))
      .orderBy(asc(qualities.name));
    return c.json({ qualities: rows });
  },
);
