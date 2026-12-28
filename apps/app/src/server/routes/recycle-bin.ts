import { Hono } from "hono";
import { object, string } from "zod";
import { canDeleteAnywhere } from "@kataria-syntex/shared/access";
import {
  recycleBinCriteriaSchema,
  recycleBinCursorSchema,
  recycleBinEntitySchema,
} from "@kataria-syntex/shared/recycle-bin";
import { requireAccess } from "../auth/access";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readScopedCursor, registerScope } from "../lib/register-read";
import { changeOperationDeletion } from "../modules/operation-records";
import { RegisterError } from "../modules/operation-register-rules";
import {
  canRestoreEntity,
  listRecycleBinPage,
  restorableEntities,
} from "../modules/recycle-bin";
import { OrderError } from "../modules/orders";
import { restoreOrder } from "../modules/orders-actions";
import { ColorRecipeError, restoreColorRecipe } from "../modules/color-recipes";
import { MasterError, restoreMaster } from "../modules/masters";
import type { AuthEnv } from "./auth-shared";

const companyQuerySchema = object({ company: string().trim().min(1).max(36) });

export const recycleBinRoute = new Hono<AuthEnv>();
recycleBinRoute.use("*", requireAuth);
recycleBinRoute.onError((error, c) => {
  if (error instanceof RegisterError)
    return apiError(c, error.code, error.status);
  if (error instanceof ColorRecipeError)
    return apiError(c, error.code, error.status);
  if (error instanceof MasterError)
    return apiError(c, error.code, error.status);
  if (error instanceof OrderError && error.status === 404)
    return apiError(c, "not_found", 404);
  throw error;
});

recycleBinRoute.get("/", requireAccess(canDeleteAnywhere), async (c) => {
  const query = recycleBinCriteriaSchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const entities = restorableEntities(c.get("auth"));
  // The listed kinds shape the page, so a cursor made with others is refused.
  const scope = await registerScope(c.get("auth"), "recycle-bin", {
    ...query.data,
    entities,
  });
  const cursor = readScopedCursor(
    c.req.query("cursor"),
    scope,
    recycleBinCursorSchema,
  );
  if (cursor === null) return apiError(c, "invalid_request", 400);
  return c.json(
    await listRecycleBinPage(getDb(c.env), entities, query.data, scope, cursor),
  );
});

recycleBinRoute.post("/:entity/:id/restore", async (c) => {
  const entity = recycleBinEntitySchema.safeParse(c.req.param("entity"));
  const id = c.req.param("id").trim();
  if (!entity.success || id.length === 0 || id.length > 36) {
    return apiError(c, "not_found", 404);
  }
  if (!canRestoreEntity(c.get("auth"), entity.data))
    return apiError(c, "forbidden", 403);
  const db = getDb(c.env);
  if (entity.data === "color_recipe") {
    await restoreColorRecipe(db, c.get("auth"), id);
    return c.json({ status: "restored" });
  }
  if (
    entity.data === "company" ||
    entity.data === "party" ||
    entity.data === "quality" ||
    entity.data === "color" ||
    entity.data === "tare_item"
  ) {
    await restoreMaster(db, c.get("auth"), entity.data, id);
    return c.json({ status: "restored" });
  }
  const company = companyQuerySchema.safeParse(c.req.query());
  if (!company.success) return apiError(c, "invalid_request", 400);
  if (entity.data === "challan" || entity.data === "job_work") {
    await changeOperationDeletion(
      db,
      c.get("auth"),
      entity.data,
      id,
      null,
      company.data.company,
    );
    return c.json({ status: "restored" });
  }
  await restoreOrder(db, c.get("auth"), company.data.company, id);
  return c.json({ status: "restored" });
});
