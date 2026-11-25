import { Hono } from "hono";
import { and, desc, eq, gt, isNotNull, exists, or } from "drizzle-orm";
import {
  canWork,
  formatOrderNumber,
  fmtDay,
  fmtKg,
  type RawSnapshot,
  type RecycleItem,
} from "@kataria-syntex/shared";
import {
  batches,
  parties,
  rawEntries,
  rawStockEvidence,
  jobSends,
  orders,
  orderLines,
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
import { hydrateOrders } from "../modules/orders";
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
  if (error instanceof RawStockError)
    return apiError(c, error.code, error.status);
  throw error;
});

recycleBinRoute.get("/", async (c) => {
  const db = getDb(c.env);
  const retained = exists(
    db
      .select({ id: rawStockEvidence.id })
      .from(rawStockEvidence)
      .where(eq(rawStockEvidence.batchId, rawEntries.batchId)),
  );
  const referenced = exists(
    db
      .select({ id: jobSends.id })
      .from(jobSends)
      .where(eq(jobSends.sourceBatchId, rawEntries.batchId)),
  );
  const [rows, orderRows] = await Promise.all([
    db
      .select({
        id: rawEntries.id,
        supplierName: parties.name,
        lotNo: batches.lotNo,
        netKg: batches.kg,
        date: rawEntries.date,
        deletedAt: rawEntries.deletedAt,
        retained: retained.mapWith(Number),
        referenced: referenced.mapWith(Number),
      })
      .from(rawEntries)
      .innerJoin(batches, eq(batches.id, rawEntries.batchId))
      .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
      .where(
        and(
          isNotNull(rawEntries.deletedAt),
          or(gt(rawEntries.deletedAt, historyCutoff()), retained, referenced),
        ),
      )
      .orderBy(desc(rawEntries.deletedAt), desc(rawEntries.id))
      .limit(50),
    db
      .select({
        id: orders.id,
        number: orders.number,
        partyName: parties.name,
        date: orders.date,
        deletedAt: orders.deletedAt,
        lineCount: db.$count(orderLines, eq(orderLines.orderId, orders.id)),
      })
      .from(orders)
      .innerJoin(parties, eq(parties.id, orders.partyId))
      .where(
        and(isNotNull(orders.deletedAt), gt(orders.deletedAt, historyCutoff())),
      )
      .orderBy(desc(orders.deletedAt), desc(orders.id))
      .limit(50),
  ]);
  const items: RecycleItem[] = rows.map((row) => {
    const deletedAt = row.deletedAt ?? toIso(new Date());
    return {
      entity: "raw_entry",
      id: row.id,
      title: row.supplierName
        ? row.lotNo
          ? `${row.supplierName} · Lot ${row.lotNo}`
          : row.supplierName
        : row.lotNo
          ? `No sender recorded · Lot ${row.lotNo}`
          : "Raw material receipt",
      description: `${row.netKg === null ? "kg unknown" : `${fmtKg(row.netKg)} kg`} · entered ${fmtDay(row.date)}`,
      deletedAt,
      purgeAt:
        row.retained > 0 || row.referenced > 0
          ? null
          : toIso(new Date(new Date(deletedAt).getTime() + RETENTION_MS)),
    };
  });
  for (const row of orderRows) {
    if (!row.deletedAt) continue;
    items.push({
      entity: "order",
      id: row.id,
      title: `${formatOrderNumber(row.number)} · ${row.partyName}`,
      description: `${row.lineCount} ${row.lineCount === 1 ? "line" : "lines"} · ordered ${fmtDay(row.date)}`,
      deletedAt: row.deletedAt,
      purgeAt: toIso(
        new Date(new Date(row.deletedAt).getTime() + RETENTION_MS),
      ),
    });
  }
  items.sort(
    (a, b) =>
      b.deletedAt.localeCompare(a.deletedAt) || b.id.localeCompare(a.id),
  );
  return c.json({ items: items.slice(0, 50) });
});

recycleBinRoute.post("/:entity/:id/restore", async (c) => {
  const entity = c.req.param("entity");
  const id = c.req.param("id").trim();
  if (
    (entity !== "raw_entry" && entity !== "order") ||
    id.length === 0 ||
    id.length > 36
  ) {
    return apiError(c, "not_found", 404);
  }
  const permission = entity === "order" ? "orders.manage" : "receipts.manage";
  if (!canWork(c.get("profile"), permission))
    return apiError(c, "forbidden", 403);
  const db = getDb(c.env);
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
          date: rawEntries.date,
          supplierId: rawEntries.supplierId,
          grossKg: rawEntries.grossKg,
          tareKg: rawEntries.tareKg,
          bags: rawEntries.bags,
          cones: rawEntries.cones,
          notes: rawEntries.notes,
          challanNo: rawEntries.supplierChallanNo,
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
      const snapshot: RawSnapshot = {
        date: row.date,
        supplierId: row.supplierId,
        ownerId: row.ownerId,
        lotNo: row.lotNo,
        netKg: row.netKg,
        grossKg: row.grossKg,
        tareKg: row.tareKg,
        bags: row.bags,
        cones: row.cones,
        notes: row.notes,
        denier: row.denier,
        challanNo: row.challanNo,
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
