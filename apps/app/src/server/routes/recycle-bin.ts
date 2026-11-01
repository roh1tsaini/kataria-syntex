import { Hono } from "hono";
import { and, desc, eq, gt, isNotNull } from "drizzle-orm";
import {
  fmtDay,
  fmtKg,
  type RawSnapshot,
  type RecycleItem,
} from "@kataria-syntex/shared";
import { batches, parties, rawEntries } from "../db/schema";
import { requireAuth } from "../auth/session";
import { businessTransaction, requireBusinessAdmin } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { toIso } from "../lib/datetime";
import { appendVersion, HistoryError, historyCutoff } from "../lib/history";
import type { AuthEnv } from "./auth-shared";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export const recycleBinRoute = new Hono<AuthEnv>();
recycleBinRoute.use("*", requireAuth);
recycleBinRoute.use("*", requireBusinessAdmin);
recycleBinRoute.onError((error, c) => {
  if (error instanceof HistoryError)
    return c.json({ error: error.code }, error.status);
  throw error;
});

recycleBinRoute.get("/", async (c) => {
  const db = getDb(c.env);
  const rows = await db
    .select({
      id: rawEntries.id,
      supplierName: parties.name,
      lotNo: batches.lotNo,
      netKg: batches.kg,
      date: rawEntries.date,
      deletedAt: rawEntries.deletedAt,
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .innerJoin(parties, eq(parties.id, rawEntries.supplierId))
    .where(
      and(
        isNotNull(rawEntries.deletedAt),
        gt(rawEntries.deletedAt, historyCutoff()),
      ),
    )
    .orderBy(desc(rawEntries.deletedAt), desc(rawEntries.id))
    .limit(50);
  const items: RecycleItem[] = rows.map((row) => {
    const deletedAt = row.deletedAt ?? toIso(new Date());
    return {
      entity: "raw_entry",
      id: row.id,
      title: row.lotNo
        ? `${row.supplierName} · Lot ${row.lotNo}`
        : row.supplierName,
      description: `${fmtKg(row.netKg)} kg · entered ${fmtDay(row.date)}`,
      deletedAt,
      purgeAt: toIso(new Date(new Date(deletedAt).getTime() + RETENTION_MS)),
    };
  });
  return c.json({ items });
});

recycleBinRoute.post("/:entity/:id/restore", async (c) => {
  const entity = c.req.param("entity");
  const id = c.req.param("id").trim();
  if (entity !== "raw_entry" || id.length === 0 || id.length > 36) {
    return apiError(c, "not_found", 404);
  }
  const db = getDb(c.env);
  await businessTransaction(db, c.get("auth"), async (tx) => {
    const [row] = await tx
      .select({
        batchId: rawEntries.batchId,
        date: rawEntries.date,
        supplierId: rawEntries.supplierId,
        grossKg: rawEntries.grossKg,
        challanNo: rawEntries.supplierChallanNo,
        lotNo: batches.lotNo,
        netKg: batches.kg,
        denier: batches.denier,
        ownerId: batches.ownerId,
        deletedAt: rawEntries.deletedAt,
      })
      .from(rawEntries)
      .innerJoin(batches, eq(batches.id, rawEntries.batchId))
      .where(
        and(
          eq(rawEntries.id, id),
          isNotNull(rawEntries.deletedAt),
          gt(rawEntries.deletedAt, historyCutoff()),
        ),
      )
      .limit(1)
      .for("update");
    if (
      !row?.deletedAt ||
      new Date(row.deletedAt).getTime() + RETENTION_MS <= Date.now()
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
      .set({ deletedAt: null, updatedAt: now })
      .where(eq(batches.id, row.batchId));
    await appendVersion(tx, {
      entity: "raw_entry",
      recordId: id,
      kind: "restore",
      before: null,
      data: snapshot,
      userId: c.get("auth").userId,
    });
  });
  return c.json({ status: "restored" });
});
