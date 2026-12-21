import { Hono } from "hono";
import { and, eq, gt, isNotNull } from "drizzle-orm";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { operationPermissions } from "@kataria-syntex/shared/packing-challan-core";
import {
  recycleBinCriteriaSchema,
  recycleBinCursorSchema,
} from "@kataria-syntex/shared/recycle-bin";
import { orders } from "../db/schema";
import { requireAuth } from "../auth/session";
import {
  businessTransaction,
  requireWorkPermission,
} from "../auth/permissions";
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
import type { AuthEnv } from "./auth-shared";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const recycleBinRoute = new Hono<AuthEnv>();
recycleBinRoute.use("*", requireAuth);
recycleBinRoute.use(
  "*",
  requireWorkPermission("history.restore", { readOnly: true }),
);
recycleBinRoute.onError((error, c) => {
  if (error instanceof HistoryError)
    return c.json({ error: error.code }, error.status);
  if (error instanceof RegisterError)
    return apiError(c, error.code, error.status);
  if (error instanceof ColorRecipeError)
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
  const entity = c.req.param("entity");
  const id = c.req.param("id").trim();
  if (
    (entity !== "order" &&
      entity !== "color_recipe" &&
      entity !== "packing" &&
      entity !== "challan" &&
      entity !== "job_work_send" &&
      entity !== "job_work_receive") ||
    id.length === 0 ||
    id.length > 36
  ) {
    return apiError(c, "not_found", 404);
  }
  const permission =
    entity === "order"
      ? "orders.manage"
      : entity === "color_recipe"
        ? "masters.manage"
        : operationPermissions[entity];
  if (!canWork(c.get("profile"), permission))
    return apiError(c, "forbidden", 403);
  const db = getDb(c.env);
  if (entity === "color_recipe") {
    await restoreColorRecipe(db, c.get("auth"), id);
    return c.json({ status: "restored" });
  }
  if (
    entity === "packing" ||
    entity === "challan" ||
    entity === "job_work_send" ||
    entity === "job_work_receive"
  ) {
    await changeOperationDeletion(db, c.get("auth"), entity, id, null);
    return c.json({ status: "restored" });
  }
  await businessTransaction(
    db,
    c.get("auth"),
    ["orders.manage", "history.restore"],
    async (tx) => {
      const [row] = await tx
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.id, id),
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
    },
  );
  return c.json({ status: "restored" });
});
