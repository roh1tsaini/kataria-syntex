import { and, desc, eq, gt, lt } from "drizzle-orm";

import type { HistoryKind } from "@kataria-syntex/shared/business";

import { history, users } from "../db/schema";
import type { Db, Transaction } from "./db";
import { generateId } from "./token";
import { toIso } from "./datetime";
import {
  allocateRecordVersion,
  allocateRecordVersions,
  bulkRowBytes,
  chunkBounded,
  HistoryError,
} from "./history-counters";
export { HistoryError } from "./history-counters";

type VersionEntry = {
  entity: string;
  recordId: string;
  kind: HistoryKind;
  /** Full snapshot of the record after this change; JSON-serialized here. */
  data: unknown;
  /** Undefined identifies a legacy gap; null is an explicit creation/empty state. */
  before?: unknown;
  userId: string;
};

const HISTORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function historyCutoff(now = new Date()): string {
  return toIso(new Date(now.getTime() - HISTORY_RETENTION_MS));
}

/**
 * Append within the stock/master transaction, after its record write has
 * acquired a row lock. The durable counter is locked in this transaction;
 * snapshot expiry cannot reset it and failed writes roll back its allocation.
 */
export async function appendVersion(
  db: Transaction,
  entry: VersionEntry,
): Promise<void> {
  const version = await allocateRecordVersion(db, entry.entity, entry.recordId);
  await db.insert(history).values({
    id: generateId(),
    entity: entry.entity,
    recordId: entry.recordId,
    version,
    kind: entry.kind,
    data: snapshotJson(entry.data),
    beforeData: entry.before === undefined ? null : snapshotJson(entry.before),
    userId: entry.userId,
    at: toIso(new Date()),
  });
}

/**
 * Bulk form of `appendVersion` for one transaction that changes many records
 * at once, such as closing every send a receive links. Versions allocate in
 * one locked pass and the snapshots insert as multi-row writes in bounded
 * chunks, so the statement count stays flat instead of growing per record.
 * Every snapshot is validated up front: an oversize payload aborts the batch
 * before any counter moves, and the surrounding transaction rolls back the
 * rest, exactly like a single append.
 */
export async function appendVersions(
  db: Transaction,
  entries: readonly VersionEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const snapshots = entries.map((entry) => ({
    entry,
    data: snapshotJson(entry.data),
    beforeData: entry.before === undefined ? null : snapshotJson(entry.before),
  }));
  const versions = await allocateRecordVersions(
    db,
    entries.map((entry) => ({
      entity: entry.entity,
      recordId: entry.recordId,
    })),
  );
  const at = toIso(new Date());
  const rows = snapshots.map((snapshot, index) => ({
    id: generateId(),
    entity: snapshot.entry.entity,
    recordId: snapshot.entry.recordId,
    version: versions[index],
    kind: snapshot.entry.kind,
    data: snapshot.data,
    beforeData: snapshot.beforeData,
    userId: snapshot.entry.userId,
    at,
  }));
  for (const chunk of chunkBounded(
    rows,
    (row) =>
      bulkRowBytes(row.data) +
      (row.beforeData === null ? 0 : bulkRowBytes(row.beforeData)),
  )) {
    await db.insert(history).values(chunk);
  }
}

type VersionRow = {
  version: number;
  kind: string;
  byName: string | null;
  at: string;
  data: string;
  beforeData: string | null;
};

/** Every version of one record, newest first. */
export async function listVersions(
  db: Db,
  entity: string,
  recordId: string,
  options: { beforeVersion?: number; limit?: number; now?: Date } = {},
): Promise<VersionRow[]> {
  return db
    .select({
      version: history.version,
      kind: history.kind,
      byName: users.name,
      at: history.at,
      data: history.data,
      beforeData: history.beforeData,
    })
    .from(history)
    .leftJoin(users, eq(history.userId, users.id))
    .where(
      and(
        eq(history.entity, entity),
        eq(history.recordId, recordId),
        gt(history.at, historyCutoff(options.now)),
        options.beforeVersion === undefined
          ? undefined
          : lt(history.version, options.beforeVersion),
      ),
    )
    .orderBy(desc(history.version))
    .limit(Math.max(1, Math.min(100, Math.trunc(options.limit ?? 50) || 50)));
}

function snapshotJson(value: unknown): string {
  const text = JSON.stringify(value);
  if (
    text === undefined ||
    new TextEncoder().encode(text).byteLength > 512 * 1024
  ) {
    throw new HistoryError("history_preparing", 503);
  }
  return text;
}

/** Recheck expiry while the restoring transaction owns the selected version. */
export async function retainedVersion(
  tx: Transaction,
  entity: string,
  recordId: string,
  version: number,
  now = new Date(),
) {
  const [row] = await tx
    .select({
      data: history.data,
      beforeData: history.beforeData,
      at: history.at,
    })
    .from(history)
    .where(
      and(
        eq(history.entity, entity),
        eq(history.recordId, recordId),
        eq(history.version, version),
        gt(history.at, historyCutoff(now)),
      ),
    )
    .limit(1)
    .for("update");
  return row;
}
