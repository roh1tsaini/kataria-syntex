import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";
import { z } from "zod";

import { parties } from "../db/schema";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { appendVersion } from "../lib/history";
import { parseTags } from "../lib/tags";
import { generateId } from "../lib/token";
import { toIso } from "../lib/datetime";
import { readJson } from "../lib/validate";
import type { AuthEnv } from "./auth-shared";

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  // The form-context tag ("supplier" when added from the raw form's supplier
  // picker); the system adds more by use. Never set from the owner picker.
  tag: z.string().trim().min(1).max(24).optional(),
});

export const partiesRoute = new Hono<AuthEnv>();
partiesRoute.use("*", requireAuth);

/** Active parties, alphabetical, tags parsed — every party picker's source. */
partiesRoute.get("/", async (c) => {
  const db = getDb(c.env);
  const rows = await db
    .select({ id: parties.id, name: parties.name, tags: parties.tags })
    .from(parties)
    .where(isNull(parties.deletedAt))
    .orderBy(asc(parties.name));
  return c.json({
    parties: rows.map((row) => ({
      id: row.id,
      name: row.name,
      tags: parseTags(row.tags),
    })),
  });
});

/** Thin create — name only; the Masters screen later owns the rest. */
partiesRoute.post("/", async (c) => {
  const body = await readJson(c.req, createSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  const db = getDb(c.env);
  const id = generateId();
  const now = toIso(new Date());
  const tags = body.tag ? [body.tag] : [];
  await db.transaction(async (tx) => {
    await tx.insert(parties).values({
      id,
      name: body.name,
      tags: JSON.stringify(tags),
      createdAt: now,
      updatedAt: now,
    });
    await appendVersion(tx, {
      entity: "party",
      recordId: id,
      kind: "create",
      data: { name: body.name, tags },
      userId: c.get("auth").userId,
    });
  });
  return c.json({ party: { id, name: body.name, tags } }, 201);
});
