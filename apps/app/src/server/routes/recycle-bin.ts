import { Hono } from "hono";
import { and, eq, gt, isNotNull, isNull, exists, or } from "drizzle-orm";
import type { RawSnapshot } from "@kataria-syntex/shared/business";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { operationPermissions } from "@kataria-syntex/shared/packing-challan-core";
import {
  recycleBinCriteriaSchema,
  recycleBinCursorSchema,
} from "@kataria-syntex/shared/recycle-bin";
import {
  batches,
  parties,
  rawEntries,
  rawStockEvidence,
  jobSends,
  orders,
} from "../db/schema";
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
import { restoreColorRecipe } from "../modules/color-recipes";
import { RegisterError } from "../modules/operation-register-rules";
import { hydrateOrders } from "../modules/orders";
import { resolveOwner } from "../modules/raw-material-data";
import { listRecycleBinPage } from "../modules/recycle-bin";
import { nextRawStockRevision } from "../modules/raw-stock-actions";
import { RawStockError } from "../modules/raw-stock-error";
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
  if (error instanceof RawStockError)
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
    (entity !== "raw_entry" &&
      entity !== "order" &&
      entity !== "packing" &&
      entity !== "challan" &&
      entity !== "color_recipe") ||
    id.length === 0 ||
    id.length > 36
  ) {
    return apiError(c, "not_found", 404);
  }
  const permission =
    entity === "order"
      ? "orders.manage"
      : entity === "raw_entry"
        ? "receipts.manage"
        : operationPermissions[entity];
  if (!canWork(c.get("profile"), permission))
    return apiError(c, "forbidden", 403);
  const db = getDb(c.env);
  if (entity === "packing" || entity === "challan") {
    await changeOperationDeletion(db, c.get("auth"), entity, id, null);
    return c.json({ status: "restored" });
  }
  if (entity === "color_recipe") {
    await restoreColorRecipe(db, c.get("auth"), id);
    return c.json({ status: "restored" });
  }
  if (entity === "order") {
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
  }
  await businessTransaction(
    db,
    c.get("auth"),
    ["receipts.manage", "history.restore"],
    async (tx) => {
      const retained = exists(
        tx
          .select({ id: rawStockEvidence.id })
          .from(rawStockEvidence)
          .where(eq(rawStockEvidence.batchId, rawEntries.batchId)),
      );
      const referenced = exists(
        tx
          .select({ id: jobSends.id })
          .from(jobSends)
          .where(eq(jobSends.sourceBatchId, rawEntries.batchId)),
      );
      const [row] = await tx
        .select({
          batchId: rawEntries.batchId,
          entryKind: rawEntries.entryKind,
          date: rawEntries.date,
          supplierId: rawEntries.supplierId,
          grossKg: rawEntries.grossKg,
          tareKg: rawEntries.tareKg,
          bags: rawEntries.bags,
          eachBagKg: rawEntries.eachBagKg,
          cones: rawEntries.cones,
          boxes: rawEntries.boxes,
          notes: rawEntries.notes,
          doNo: rawEntries.doNo,
          challanNo: rawEntries.supplierChallanNo,
          invoiceNo: rawEntries.invoiceNo,
          creditNoteWithStock: rawEntries.creditNoteWithStock,
          lotNo: batches.lotNo,
          netKg: batches.kg,
          denier: batches.denier,
          ownerId: batches.ownerId,
          deletedAt: rawEntries.deletedAt,
          stockRevision: batches.stockRevision,
          retained: retained.mapWith(Number),
          referenced: referenced.mapWith(Number),
        })
        .from(rawEntries)
        .innerJoin(batches, eq(batches.id, rawEntries.batchId))
        .where(
          and(
            eq(rawEntries.id, id),
            isNotNull(rawEntries.deletedAt),
            or(gt(rawEntries.deletedAt, historyCutoff()), retained, referenced),
          ),
        )
        .limit(1)
        .for("update");
      if (
        !row?.deletedAt ||
        (row.retained === 0 &&
          row.referenced === 0 &&
          new Date(row.deletedAt).getTime() + RETENTION_MS <= Date.now())
      ) {
        throw new HistoryError("not_found", 404);
      }
      // A receipt whose supplier or owner was binned meanwhile stays binned:
      // restore never reports the stale master, it fails as not found.
      if (row.supplierId !== null) {
        const [supplier] = await tx
          .select({ id: parties.id })
          .from(parties)
          .where(and(eq(parties.id, row.supplierId), isNull(parties.deletedAt)))
          .limit(1);
        if (!supplier) throw new HistoryError("not_found", 404);
      }
      const owner = await resolveOwner(tx, row.ownerId);
      if (!owner) throw new HistoryError("not_found", 404);
      const snapshot: RawSnapshot = {
        entryKind:
          row.entryKind === "opening_stock" ? "opening_stock" : "receipt",
        date: row.date,
        supplierId: row.supplierId,
        ownerId: row.ownerId,
        lotNo: row.lotNo,
        netKg: row.netKg,
        grossKg: row.grossKg,
        tareKg: row.tareKg,
        bags: row.bags,
        eachBagKg: row.eachBagKg,
        cones: row.cones,
        boxes: row.boxes,
        notes: row.notes,
        denier: row.denier,
        doNo: row.doNo,
        challanNo: row.challanNo,
        invoiceNo: row.invoiceNo,
        creditNoteWithStock: Boolean(row.creditNoteWithStock),
      };
      const now = toIso(new Date());
      await tx
        .update(rawEntries)
        .set({ deletedAt: null, updatedAt: now })
        .where(eq(rawEntries.id, id));
      await tx
        .update(batches)
        .set({
          deletedAt: null,
          updatedAt: now,
          stockRevision: nextRawStockRevision(row.stockRevision),
        })
        .where(eq(batches.id, row.batchId));
      await appendVersion(tx, {
        entity: "raw_entry",
        recordId: id,
        kind: "restore",
        before: null,
        data: snapshot,
        userId: c.get("auth").userId,
      });
    },
  );
  return c.json({ status: "restored" });
});
