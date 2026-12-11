import { masterNameSchema, newMaster } from "@kataria-syntex/shared/masters";
import { MasterError, saveMaster } from "../modules/masters";
import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";
import { object, string } from "zod";

import { companies } from "../db/schema";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readJson } from "../lib/validate";
import type { AuthEnv } from "./auth-shared";

const createSchema = object({
  name: masterNameSchema,
});

export const companiesRoute = new Hono<AuthEnv>();
companiesRoute.use("*", requireAuth);
companiesRoute.onError((error, c) => {
  if (error instanceof MasterError)
    return apiError(c, error.code, error.code === "not_found" ? 404 : 400);
  throw error;
});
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

/** Name-only creation from a shared entry picker. */
companiesRoute.post("/", requireWorkPermission("masters.manage"), async (c) => {
  const body = await readJson(c.req, createSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  const defaults = newMaster("company");
  const input = { ...defaults, name: body.name };
  const record = await saveMaster(getDb(c.env), input, c.get("auth"));
  return c.json({ company: record }, 201);
});
