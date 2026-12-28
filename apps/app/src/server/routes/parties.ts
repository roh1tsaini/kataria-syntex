import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";

import { parties } from "../db/schema";
import { requireView } from "../auth/access";
import { requireAuth } from "../auth/session";
import { getDb } from "../lib/db";
import type { AuthEnv } from "./auth-shared";

export const partiesRoute = new Hono<AuthEnv>();
partiesRoute.use("*", requireAuth);
/** Active parties, alphabetical: every party picker's source. */
partiesRoute.get(
  "/",
  requireView("orders", "job_work", "challans", "tracker", "masters"),
  async (c) => {
    const db = getDb(c.env);
    const rows = await db
      .select({ id: parties.id, name: parties.name })
      .from(parties)
      .where(isNull(parties.deletedAt))
      .orderBy(asc(parties.name));
    return c.json({ parties: rows });
  },
);
