import { eq, sql } from "drizzle-orm";
import { history, versionCounters, appSettings } from "../db/schema";
import type { Db, Transaction } from "./db";

export const HISTORY_BACKFILL_KEY = "history-counters-v1";
const MAX_VERSION = 2_147_483_647;

export class HistoryError extends Error {
  constructor(
    public readonly code:
      "history_preparing" | "history_version_exhausted" | "not_found",
    public readonly status: 503 | 409 | 404,
  ) {
    super(code);
    this.name = "HistoryError";
  }
}

export type VersionFloor = {
  entity: string;
  recordId: string;
  version: number;
};

export function counterKey(entity: string, recordId: string): string {
  if (
    !/^[a-z_]{1,24}$/.test(entity) ||
    recordId.length < 1 ||
    recordId.length > 80
  ) {
    throw new HistoryError("history_preparing", 503);
  }
  return `${entity}:${recordId}`;
}

function checkedVersion(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_VERSION) {
    throw new HistoryError("history_version_exhausted", 409);
  }
  return value;
}

/** One statement, even when a color has many current/removed recipe identities. */
export async function rememberVersionFloors(
  tx: Transaction,
  entries: readonly VersionFloor[],
): Promise<void> {
  if (entries.length > 128) throw new HistoryError("history_preparing", 503);
  const floors = new Map<string, number>();
  for (const entry of entries) {
    const key = counterKey(entry.entity, entry.recordId);
    const value = checkedVersion(entry.version);
    floors.set(key, Math.max(floors.get(key) ?? 0, value));
  }
  if (floors.size === 0) return;
  await tx
    .insert(versionCounters)
    .values([...floors].map(([key, lastVersion]) => ({ key, lastVersion })))
    .onDuplicateKeyUpdate({
      set: {
        lastVersion: sql`GREATEST(${versionCounters.lastVersion}, VALUES(last_version))`,
      },
    });
}

/**
 * The counter row stays locked until the surrounding business transaction ends.
 * The locked read is an equality on the primary key with `limit 1`, which TiDB
 * plans as `PointGet` + `SelectLock`, so the lock lands on the counter row
 * itself. An aggregate over the same row would be planned as
 * `LogicalAggregation`, which drops the row handle below `SelectLock` and
 * leaves nothing locked. The same statement also answers the newest retained
 * snapshot, because a counter seeded mid-backfill can sit behind the history a
 * record already carries; taking the larger of the two keeps an edit from ever
 * reusing a version the unique record index already holds.
 *
 * A missing counter is seeded at zero with an idempotent insert and re-read
 * under the same lock, so two first edits of one record still serialise on the
 * primary key instead of racing into it. A live counter answers in two round
 * trips: read it, then bump it. A missing counter costs the seed plus that pair.
 */
export async function allocateRecordVersion(
  tx: Transaction,
  entity: string,
  recordId: string,
): Promise<number> {
  const key = counterKey(entity, recordId);
  const readCounter = () =>
    tx
      .select({
        lastVersion: versionCounters.lastVersion,
        legacyMax: sql<
          number | null
        >`COALESCE((SELECT MAX(${history.version}) FROM ${history} WHERE ${history.entity} = ${entity} AND ${history.recordId} = ${recordId}), 0)`.as(
          "legacy_max",
        ),
      })
      .from(versionCounters)
      .where(eq(versionCounters.key, key))
      .limit(1)
      .for("update");
  let [locked] = await readCounter();
  if (!locked) {
    await tx
      .insert(versionCounters)
      .values({ key, lastVersion: 0 })
      .onDuplicateKeyUpdate({ set: { key: sql`${versionCounters.key}` } });
    [locked] = await readCounter();
    if (!locked) throw new HistoryError("history_preparing", 503);
  }
  const next = checkedVersion(
    Math.max(Number(locked.lastVersion), Number(locked.legacyMax ?? 0)) + 1,
  );
  await tx
    .update(versionCounters)
    .set({
      lastVersion: sql`GREATEST(${versionCounters.lastVersion}, ${next})`,
    })
    .where(eq(versionCounters.key, key));
  return next;
}

export async function historyBackfillComplete(db: Db): Promise<boolean> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, HISTORY_BACKFILL_KEY))
    .limit(1);
  if (!row) return false;
  let state: unknown;
  try {
    state = JSON.parse(row.value);
  } catch {
    // Name the problem, never the value. The scheduled backfill restarts its
    // checkpoint when it cannot be read, so a damaged setting repairs itself
    // instead of reading as "never backfilled" forever.
    console.error("history_backfill_state_unreadable", HISTORY_BACKFILL_KEY);
    return false;
  }
  return (
    typeof state === "object" &&
    state !== null &&
    "phase" in state &&
    state.phase === "done"
  );
}
