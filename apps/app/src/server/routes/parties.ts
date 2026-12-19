import { masterNameSchema, newMaster } from "@kataria-syntex/shared/masters";
import { MasterError, saveMaster } from "../modules/masters";
import { Hono } from "hono";
import { asc, isNull } from "drizzle-orm";
import { object } from "zod";

import { parties } from "../db/schema";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readJson } from "../lib/validate";
import type { AuthEnv } from "./auth-shared";

const createSchema = object({
  name: masterNameSchema,
});

export const partiesRoute = new Hono<AuthEnv>();
partiesRoute.use("*", requireAuth);
partiesRoute.onError((error, c) => {
  if (error instanceof MasterError)
    return apiError(c, error.code, error.code === "not_found" ? 404 : 400);
  throw error;
});
partiesRoute.use(
  "*",
  requireWorkPermission("masters.manage", { referenceRead: true }),
);

/** Active parties, alphabetical: every party picker's source. */
partiesRoute.get("/", async (c) => {
  const db = getDb(c.env);
  const rows = await db
    .select({ id: parties.id, name: parties.name })
    .from(parties)
    .where(isNull(parties.deletedAt))
    .orderBy(asc(parties.name));
  return c.json({ parties: rows });
});

/** Name-only creation from a shared entry picker. */
partiesRoute.post("/", requireWorkPermission("masters.manage"), async (c) => {
  const body = await readJson(c.req, createSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  const defaults = newMaster("party");
  if (defaults.kind !== "party") return apiError(c, "invalid_request", 400);
  const input = {
    ...defaults,
    name: body.name,
  };
  const record = await saveMaster(getDb(c.env), input, c.get("auth"));
  return c.json({ party: record }, 201);
});
