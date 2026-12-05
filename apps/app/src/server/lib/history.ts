import { and, desc, eq, gt, lt } from "drizzle-orm";

import type { HistoryKind } from "@kataria-syntex/shared/business";

import { history, users } from "../db/schema";
import type { Db, Transaction } from "./db";
import { generateId } from "./token";
import { toIso } from "./datetime";
import { allocateRecordVersion, HistoryError } from "./history-counters";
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
