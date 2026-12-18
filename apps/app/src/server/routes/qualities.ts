import { newMaster } from "@kataria-syntex/shared/masters";
import { MasterError, saveMaster } from "../modules/masters";
import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";
import { object, string } from "zod";

import { qualities } from "../db/schema";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { parseTags } from "../lib/tags";
import { readJson } from "../lib/validate";
import type { AuthEnv } from "./auth-shared";

const createSchema = object({
  name: string().trim().min(1).max(60),
});

export const qualitiesRoute = new Hono<AuthEnv>();
qualitiesRoute.use("*", requireAuth);
qualitiesRoute.onError((error, c) => {
  if (error instanceof MasterError)
    return apiError(c, error.code, error.code === "not_found" ? 404 : 400);
  throw error;
});
qualitiesRoute.use(
  "*",
  requireWorkPermission("masters.manage", { referenceRead: true }),
);

/** The denier/quality list, alphabetical: every operation form's quality picker. */
qualitiesRoute.get("/", async (c) => {
  const db = getDb(c.env);
  const rows = await db
    .select({
      id: qualities.id,
      name: qualities.name,
      aliases: qualities.aliases,
    })
    .from(qualities)
    .where(isNull(qualities.deletedAt))
    .orderBy(asc(qualities.name));
  return c.json({
    qualities: rows.map((row) => ({
      ...row,
      aliases: parseTags(row.aliases ?? "[]"),
    })),
  });
});

/** Name-only creation from a shared entry picker. */
qualitiesRoute.post("/", requireWorkPermission("masters.manage"), async (c) => {
  const body = await readJson(c.req, createSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  const defaults = newMaster("quality");
  const input = { ...defaults, name: body.name };
  const record = await saveMaster(getDb(c.env), input, c.get("auth"));
  return c.json({ quality: record }, 201);
});
