import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";
import { z } from "zod";

import { qualities } from "../db/schema";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { appendVersion } from "../lib/history";
import { generateId } from "../lib/token";
import { toIso } from "../lib/datetime";
import { readJson } from "../lib/validate";
import type { AuthEnv } from "./auth-shared";

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
});

export const qualitiesRoute = new Hono<AuthEnv>();
qualitiesRoute.use("*", requireAuth);

/** The denier/quality list, alphabetical — the raw form's denier picker. */
qualitiesRoute.get("/", async (c) => {
  const db = getDb(c.env);
  const rows = await db
    .select({ id: qualities.id, name: qualities.name })
    .from(qualities)
    .where(isNull(qualities.deletedAt))
    .orderBy(asc(qualities.name));
  return c.json({ qualities: rows });
});

/** Thin create — name only; the Masters screen later owns the rest. */
qualitiesRoute.post("/", async (c) => {
  const body = await readJson(c.req, createSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  const db = getDb(c.env);
  const id = generateId();
  const now = toIso(new Date());
  await db.transaction(async (tx) => {
    await tx
      .insert(qualities)
      .values({ id, name: body.name, createdAt: now, updatedAt: now });
    await appendVersion(tx, {
      entity: "quality",
      recordId: id,
      kind: "create",
      data: { name: body.name },
      userId: c.get("auth").userId,
    });
  });
  return c.json({ quality: { id, name: body.name } }, 201);
});
