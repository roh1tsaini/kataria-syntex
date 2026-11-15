import { Hono } from "hono";
import { and, desc, eq, gt, isNotNull, exists, or } from "drizzle-orm";
import {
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
  const rows = await db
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
    .limit(50);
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
  return c.json({ items });
});

recycleBinRoute.post(
  "/:entity/:id/restore",
  requireWorkPermission("receipts.manage"),
  async (c) => {
    const entity = c.req.param("entity");
    const id = c.req.param("id").trim();
    if (entity !== "raw_entry" || id.length === 0 || id.length > 36) {
      return apiError(c, "not_found", 404);
    }
    const db = getDb(c.env);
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
              or(
                gt(rawEntries.deletedAt, historyCutoff()),
                retained,
                referenced,
              ),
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
  },
);
