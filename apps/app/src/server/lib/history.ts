import { and, desc, eq, sql } from "drizzle-orm";

import type { HistoryKind } from "@kataria-syntex/shared";

import { history, users } from "../db/schema";
import type { Db } from "./db";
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
 * The insert statement for one version. Callers place it in the same
 * `db.batch()` as the write it describes, so a change and its version land in
 * one transaction; the number is computed inside the statement (the unique
 * index turns a lost race into a loud failure, never silent history loss).
 */
export function versionStatement(db: Db, entry: VersionEntry) {
  return db.insert(history).values({
    id: generateId(),
    entity: entry.entity,
    recordId: entry.recordId,
    version: sql`(COALESCE((SELECT MAX(${history.version}) FROM ${history} WHERE ${history.entity} = ${entry.entity} AND ${history.recordId} = ${entry.recordId}), 0) + 1)`,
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
