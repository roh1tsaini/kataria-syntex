import { and, desc, eq } from "drizzle-orm";

import type { HistoryKind } from "@kataria-syntex/shared";

import { history, users } from "../db/schema";
import type { Db, Transaction } from "./db";
import { generateId } from "./token";
import { toIso } from "./datetime";

type VersionEntry = {
  entity: string;
  recordId: string;
  kind: HistoryKind;
  /** Full snapshot of the record after this change; JSON-serialized here. */
  data: unknown;
  userId: string;
};

/**
 * Append within the stock/master transaction, after its record write has
 * acquired a row lock. A locking read sees the latest version even when
 * another writer committed after this TiDB transaction began. The unique
 * index rejects conflicting versions rather than silently losing history.
 */
export async function appendVersion(
  db: Transaction,
  entry: VersionEntry,
): Promise<void> {
  const rows = await db
    .select({ version: history.version })
    .from(history)
    .where(
      and(
        eq(history.entity, entry.entity),
        eq(history.recordId, entry.recordId),
      ),
    )
    .orderBy(desc(history.version))
    .limit(1)
    .for("update");
  await db.insert(history).values({
    id: generateId(),
    entity: entry.entity,
    recordId: entry.recordId,
    version: (rows[0]?.version ?? 0) + 1,
    kind: entry.kind,
    data: JSON.stringify(entry.data),
    userId: entry.userId,
    at: toIso(new Date()),
  });
}

export type VersionRow = {
  version: number;
  kind: string;
  byName: string | null;
  at: string;
  data: string;
};

/** Every version of one record, newest first. */
export async function listVersions(
  db: Db,
  entity: string,
  recordId: string,
): Promise<VersionRow[]> {
  return db
    .select({
      version: history.version,
      kind: history.kind,
      byName: users.name,
      at: history.at,
      data: history.data,
    })
    .from(history)
    .leftJoin(users, eq(history.userId, users.id))
    .where(and(eq(history.entity, entity), eq(history.recordId, recordId)))
    .orderBy(desc(history.version));
}
