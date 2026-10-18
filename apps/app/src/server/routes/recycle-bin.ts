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
import { getDb, runBatch, type Db } from "../lib/db";
import { toIso } from "../lib/datetime";
import { versionStatement } from "../lib/history";
import type { AuthEnv } from "./auth-shared";

/** Decided retention: a deleted record is restorable for 30 days, then it and
 *  every one of its versions are purged for good. */
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Lazy purge — runs whenever the bin is read or restored from, so expired
 *  records leave without a cron trigger. */
async function purgeExpired(db: Db): Promise<void> {
  const cutoff = toIso(new Date(Date.now() - RETENTION_MS));
  const expired = await db
    .select({ id: rawEntries.id, batchId: rawEntries.batchId })
    .from(rawEntries)
    .where(
      and(isNotNull(rawEntries.deletedAt), lt(rawEntries.deletedAt, cutoff)),
    );
  if (expired.length === 0) return;
  // One batch per 20 records: a long gap can expire many rows at once and a
  // single unbounded batch would grow without a ceiling.
  for (let i = 0; i < expired.length; i += 20) {
    await runBatch(
      db,
      expired
        .slice(i, i + 20)
        .flatMap((row) => [
          db.delete(rawEntries).where(eq(rawEntries.id, row.id)),
          db.delete(batches).where(eq(batches.id, row.batchId)),
          db
            .delete(history)
            .where(
              and(
                eq(history.entity, "raw_entry"),
                eq(history.recordId, row.id),
              ),
            ),
        ]),
    );
  }
}

export const recycleBinRoute = new Hono<AuthEnv>();
recycleBinRoute.use("*", requireAuth);

/** Everything in the bin, newest deletion first. */
recycleBinRoute.get("/", async (c) => {
  const db = getDb(c.env.DB);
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

  const db = getDb(c.env.DB);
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
  await db.batch([
    db
      .update(rawEntries)
      .set({ deletedAt: null, updatedAt: now })
      .where(eq(rawEntries.id, id)),
    db
      .update(batches)
      .set({ deletedAt: null, updatedAt: now })
      .where(eq(batches.id, row.batchId)),
    versionStatement(db, {
      entity: "raw_entry",
      recordId: id,
      kind: "restore",
      data: snapshot,
      userId: c.get("auth").userId,
    }),
  ]);
  return c.json({ status: "restored" });
});
