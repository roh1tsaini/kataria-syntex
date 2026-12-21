import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";

import { companies } from "../db/schema";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { getDb } from "../lib/db";
import type { AuthEnv } from "./auth-shared";

export const companiesRoute = new Hono<AuthEnv>();
companiesRoute.use("*", requireAuth);
companiesRoute.use(
  "*",
  requireWorkPermission("masters.manage", { referenceRead: true }),
);

/** Active companies, alphabetical: the switcher and every owner picker. */
companiesRoute.get("/", async (c) => {
  const db = getDb(c.env);
  const rows = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(isNull(companies.deletedAt))
    .orderBy(asc(companies.name));
  return c.json({ companies: rows });
});
