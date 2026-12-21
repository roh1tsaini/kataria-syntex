import { Hono } from "hono";
import { and, eq, gt, isNotNull } from "drizzle-orm";
import { object, string } from "zod";
import {
  recycleBinCriteriaSchema,
  recycleBinCursorSchema,
  recycleBinEntitySchema,
} from "@kataria-syntex/shared/recycle-bin";
import { orders } from "../db/schema";
import { requireAuth } from "../auth/session";
import { businessTransaction } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { toIso } from "../lib/datetime";
import { appendVersion, HistoryError, historyCutoff } from "../lib/history";
import { readScopedCursor, registerScope } from "../lib/register-read";
import { changeOperationDeletion } from "../modules/operation-records";
import { RegisterError } from "../modules/operation-register-rules";
import { hydrateOrders } from "../modules/orders";
import { listRecycleBinPage } from "../modules/recycle-bin";
import { ColorRecipeError, restoreColorRecipe } from "../modules/color-recipes";
import { MasterError, restoreMaster } from "../modules/masters";
import type { AuthEnv } from "./auth-shared";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const companyQuerySchema = object({ company: string().trim().min(1).max(36) });

export const recycleBinRoute = new Hono<AuthEnv>();
recycleBinRoute.use("*", requireAuth);
recycleBinRoute.onError((error, c) => {
  if (error instanceof HistoryError)
    return c.json({ error: error.code }, error.status);
  if (error instanceof RegisterError)
    return apiError(c, error.code, error.status);
  if (error instanceof ColorRecipeError)
    return apiError(c, error.code, error.status);
  if (error instanceof MasterError)
    return apiError(c, error.code, error.status);
  throw error;
});

recycleBinRoute.get("/", async (c) => {
  const query = recycleBinCriteriaSchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const scope = await registerScope(c.get("auth"), "recycle-bin", query.data);
  const cursor = readScopedCursor(
    c.req.query("cursor"),
    scope,
    recycleBinCursorSchema,
  );
  if (cursor === null) return apiError(c, "invalid_request", 400);
  return c.json(
    await listRecycleBinPage(getDb(c.env), query.data, scope, cursor),
  );
});

recycleBinRoute.post("/:entity/:id/restore", async (c) => {
  const entity = recycleBinEntitySchema.safeParse(c.req.param("entity"));
  const id = c.req.param("id").trim();
  if (!entity.success || id.length === 0 || id.length > 36) {
    return apiError(c, "not_found", 404);
  }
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
  if (
    entity.data === "packing" ||
    entity.data === "challan" ||
    entity.data === "job_work_send" ||
    entity.data === "job_work_receive"
  ) {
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
  await businessTransaction(db, c.get("auth"), async (tx) => {
    const [row] = await tx
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.id, id),
          eq(orders.companyId, company.data.company),
          isNotNull(orders.deletedAt),
          gt(orders.deletedAt, historyCutoff()),
        ),
      )
      .limit(1)
      .for("update");
    if (
      !row?.deletedAt ||
      new Date(row.deletedAt).getTime() + RETENTION_MS <= Date.now()
    )
      throw new HistoryError("not_found", 404);
    const now = toIso(new Date());
    const restoredRow = {
      ...row,
      deletedAt: null,
      updatedAt: now,
      revision: row.revision + 1,
    };
    await tx
      .update(orders)
      .set({
        deletedAt: null,
        updatedAt: now,
        revision: restoredRow.revision,
      })
      .where(eq(orders.id, id));
    const [restoredOrder] = await hydrateOrders(tx, [restoredRow]);
    await appendVersion(tx, {
      entity: "order",
      recordId: id,
      kind: "restore",
      before: null,
      data: restoredOrder,
      userId: c.get("auth").userId,
    });
  });
  return c.json({ status: "restored" });
});
