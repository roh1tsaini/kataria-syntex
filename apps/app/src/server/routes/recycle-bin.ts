import { Hono } from "hono";
import { and, desc, eq, isNotNull, lt } from "drizzle-orm";

import {
  fmtDay,
  fmtKg,
  type RawSnapshot,
  type RecycleItem,
} from "@kataria-syntex/shared";

import { batches, history, parties, rawEntries } from "../db/schema";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb, type Database } from "../lib/db";
import { toIso } from "../lib/datetime";
import { appendVersion } from "../lib/history";
import type { AuthEnv } from "./auth-shared";

/** Decided retention: a deleted record is restorable for 30 days, then it and
 *  every one of its versions are purged for good. */
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Lazy purge — runs whenever the bin is read or restored from, so expired
 *  records leave without a cron trigger. */
async function purgeExpired(db: Database): Promise<void> {
  const cutoff = toIso(new Date(Date.now() - RETENTION_MS));
  const expired = await db
    .select({ id: rawEntries.id, batchId: rawEntries.batchId })
    .from(rawEntries)
    .where(
      and(isNotNull(rawEntries.deletedAt), lt(rawEntries.deletedAt, cutoff)),
    );
  if (expired.length === 0) return;
  // Bound each transaction so a long gap cannot produce an unbounded purge.
  for (let i = 0; i < expired.length; i += 20) {
    await db.transaction(async (tx) => {
      for (const row of expired.slice(i, i + 20)) {
        await tx.delete(rawEntries).where(eq(rawEntries.id, row.id));
        await tx.delete(batches).where(eq(batches.id, row.batchId));
        await tx
          .delete(history)
          .where(
            and(eq(history.entity, "raw_entry"), eq(history.recordId, row.id)),
          );
      }
    });
  }
}

export const recycleBinRoute = new Hono<AuthEnv>();
recycleBinRoute.use("*", requireAuth);

/** Everything in the bin, newest deletion first. */
recycleBinRoute.get("/", async (c) => {
  const db = getDb(c.env);
  await purgeExpired(db);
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
    .where(isNotNull(rawEntries.deletedAt))
    .orderBy(desc(rawEntries.deletedAt));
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

/** Exact restore — the entry and its stock come back as they were. */
recycleBinRoute.post("/:entity/:id/restore", async (c) => {
  const entity = c.req.param("entity");
  const id = c.req.param("id");
  if (entity !== "raw_entry") return apiError(c, "not_found", 404);

  const db = getDb(c.env);
  await purgeExpired(db);
  const rows = await db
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
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .where(and(eq(rawEntries.id, id), isNotNull(rawEntries.deletedAt)));
  const row = rows[0];
  if (!row) return apiError(c, "not_found", 404);

  const now = toIso(new Date());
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
  await db.transaction(async (tx) => {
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
      data: snapshot,
      userId: c.get("auth").userId,
    });
  });
  return c.json({ status: "restored" });
});
