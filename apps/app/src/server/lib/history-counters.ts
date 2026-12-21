import { and, eq, inArray, sql } from "drizzle-orm";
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

/** Most rows one bulk statement carries. */
const BULK_STATEMENT_MAX_ROWS = 50;

/**
 * Statement byte bound for one bulk write, compared against `bulkRowBytes`
 * estimates rather than raw payload sizes. The TiDB HTTP driver documents no
 * per-request cap of its own, so the bound stays conservative on purpose: one
 * million estimated bytes keeps every multi-row chunk far inside a single
 * round trip, well below TiDB's default 64 MiB max_allowed_packet. A row
 * whose estimate alone exceeds the bound still forms its own chunk, so a
 * valid oversized snapshot keeps writing alone.
 */
export const BULK_STATEMENT_MAX_BYTES = 1_000_000;

/**
 * Fixed per-row byte allowance for the statement syntax around a payload:
 * parentheses, commas, quotes and the non-payload columns such as ids, kind,
 * version and timestamps, each also escaped worst case.
 */
const BULK_ROW_SYNTAX_BYTES = 1_024;

const textEncoder = new TextEncoder();

/** UTF-8 byte length, the unit the bulk statement byte bound counts in. */
export function utf8Bytes(text: string): number {
  return textEncoder.encode(text).byteLength;
}

/**
 * Conservative byte estimate for one row inside a bulk statement. The TiDB
 * HTTP driver inlines every value into the SQL text and escapes quotes,
 * backslashes and control characters into two-byte sequences, so any payload
 * byte can double: payload bytes count twice, plus the fixed syntax
 * allowance. Chunk bounds compare against this estimate, so the emitted
 * statement stays under the byte cap even for a worst-case payload.
 */
export function bulkRowBytes(payload: string): number {
  return utf8Bytes(payload) * 2 + BULK_ROW_SYNTAX_BYTES;
}

/**
 * Split rows into statement-sized chunks bounded by row count and by the
 * estimated statement bytes, so one bulk write stays inside a single TiDB
 * HTTP round trip. Callers measure each row with `bulkRowBytes`, which counts
 * payload bytes twice for worst-case driver escaping plus a fixed syntax
 * allowance. Chunks keep the input order, and a row that alone exceeds the
 * byte bound still forms its own chunk.
 */
export function chunkBounded<Row>(
  rows: readonly Row[],
  bytes: (row: Row) => number,
  maxRows = BULK_STATEMENT_MAX_ROWS,
  maxBytes = BULK_STATEMENT_MAX_BYTES,
): Row[][] {
  const chunks: Row[][] = [];
  let chunk: Row[] = [];
  let chunkBytes = 0;
  for (const row of rows) {
    const rowBytes = bytes(row);
    if (
      chunk.length > 0 &&
      (chunk.length >= maxRows || chunkBytes + rowBytes > maxBytes)
    ) {
      chunks.push(chunk);
      chunk = [];
      chunkBytes = 0;
    }
    chunk.push(row);
    chunkBytes += rowBytes;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}

export type VersionRequest = {
  entity: string;
  recordId: string;
};

/**
 * Bulk form of `allocateRecordVersion` for one transaction that edits many
 * records at once. One locked read covers every live counter, one idempotent
 * seed plus one re-read cover the missing ones, and one CASE update bumps
 * them all, instead of two to four round trips per record. Every bulk writer
 * requests its counter keys in the same sorted order, which is what keeps two
 * concurrent bulk allocations from deadlocking over counter rows; the ORDER
 * BY states that order in the SQL, but the clause alone does not prove the
 * sequence TiDB takes the row locks, since the optimizer chooses the scan.
 * Each record still allocates past the larger of its durable counter and its
 * newest retained snapshot, exactly like the single-row path. Versions come
 * back in the order the entries were passed; a repeated record keeps
 * climbing past the version its own earlier entry took.
 */
export async function allocateRecordVersions(
  tx: Transaction,
  entries: readonly VersionRequest[],
): Promise<number[]> {
  if (entries.length === 0) return [];
  const requested = entries.map((entry, index) => ({
    index,
    key: counterKey(entry.entity, entry.recordId),
    entity: entry.entity,
    recordId: entry.recordId,
  }));
  // Every bulk writer sorts its keys the same way; the ORDER BY in the read
  // below states that order in the SQL, though the clause alone does not
  // prove TiDB's lock acquisition sequence.
  const byKey = [...requested].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : a.index - b.index,
  );
  const keys = [...new Set(byKey.map((entry) => entry.key))];
  const keyBytes = (key: string) => bulkRowBytes(key);
  const locked = new Map<string, number>();
  const readCounters = async (chunk: readonly string[]) => {
    const rows = await tx
      .select({
        key: versionCounters.key,
        lastVersion: versionCounters.lastVersion,
      })
      .from(versionCounters)
      .where(inArray(versionCounters.key, [...chunk]))
      .orderBy(versionCounters.key)
      .for("update");
    for (const row of rows) locked.set(row.key, Number(row.lastVersion));
  };
  for (const chunk of chunkBounded(keys, keyBytes)) await readCounters(chunk);
  const missing = keys.filter((key) => !locked.has(key));
  if (missing.length > 0) {
    for (const chunk of chunkBounded(missing, keyBytes)) {
      await tx
        .insert(versionCounters)
        .values(chunk.map((key) => ({ key, lastVersion: 0 })))
        .onDuplicateKeyUpdate({ set: { key: sql`${versionCounters.key}` } });
    }
    for (const chunk of chunkBounded(missing, keyBytes)) {
      await readCounters(chunk);
    }
    if (missing.some((key) => !locked.has(key))) {
      throw new HistoryError("history_preparing", 503);
    }
  }
  // The newest retained snapshot per record, read once the counter locks are
  // held: no writer can append history for these records without first taking
  // the same counter lock, so the grouped read cannot race an append. Like
  // the single-row path, this read stays a plain scan; an aggregate over the
  // counter row itself would drop the row handle below the lock.
  const legacyMax = new Map<string, number>();
  const byEntity = new Map<string, string[]>();
  for (const entry of byKey) {
    const group = byEntity.get(entry.entity);
    if (group) group.push(entry.recordId);
    else byEntity.set(entry.entity, [entry.recordId]);
  }
  for (const [entity, recordIds] of byEntity) {
    const unique = [...new Set(recordIds)];
    for (const chunk of chunkBounded(unique, (id) => bulkRowBytes(id))) {
      const rows = await tx
        .select({
          recordId: history.recordId,
          maxVersion: sql<number>`coalesce(max(${history.version}), 0)`.as(
            "max_version",
          ),
        })
        .from(history)
        .where(
          and(eq(history.entity, entity), inArray(history.recordId, chunk)),
        )
        .groupBy(history.recordId);
      for (const row of rows) {
        legacyMax.set(counterKey(entity, row.recordId), Number(row.maxVersion));
      }
    }
  }
  const allocated = new Map<string, number>();
  const versions: number[] = [];
  for (const entry of byKey) {
    const next = checkedVersion(
      Math.max(
        locked.get(entry.key) ?? 0,
        legacyMax.get(entry.key) ?? 0,
        allocated.get(entry.key) ?? 0,
      ) + 1,
    );
    allocated.set(entry.key, next);
    versions[entry.index] = next;
  }
  const bumps = [...allocated].map(([key, next]) => ({ key, next }));
  for (const chunk of chunkBounded(bumps, (bump) => bulkRowBytes(bump.key))) {
    await tx
      .update(versionCounters)
      .set({
        lastVersion: sql`case ${versionCounters.key} ${sql.join(
          chunk.map(
            (bump) =>
              sql`when ${bump.key} then GREATEST(${versionCounters.lastVersion}, ${bump.next})`,
          ),
          sql` `,
        )} else ${versionCounters.lastVersion} end`,
      })
      .where(
        inArray(
          versionCounters.key,
          chunk.map((bump) => bump.key),
        ),
      );
  }
  return versions;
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
