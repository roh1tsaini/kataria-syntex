import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";
import { z } from "zod";

import { companies } from "../db/schema";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { versionStatement } from "../lib/history";
import { generateId } from "../lib/token";
import { toIso } from "../lib/datetime";
import { readJson } from "../lib/validate";
import type { AuthEnv } from "./auth-shared";

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

export const companiesRoute = new Hono<AuthEnv>();
companiesRoute.use("*", requireAuth);

/** Active companies, alphabetical — the switcher and every owner picker. */
companiesRoute.get("/", async (c) => {
  const db = getDb(c.env.DB);
  const rows = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies)
    .where(isNull(companies.deletedAt))
    .orderBy(asc(companies.name));
  return c.json({ companies: rows });
});

/** Thin create — name only; the Masters screen later owns the rest. */
companiesRoute.post("/", async (c) => {
  const body = await readJson(c.req, createSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  const db = getDb(c.env.DB);
  const id = generateId();
  const now = toIso(new Date());
  await db.batch([
    db
      .insert(companies)
      .values({ id, name: body.name, createdAt: now, updatedAt: now }),
    versionStatement(db, {
      entity: "company",
      recordId: id,
      kind: "create",
      data: { name: body.name },
      userId: c.get("auth").userId,
    }),
  ]);
  return c.json({ company: { id, name: body.name } }, 201);
});
