import { drizzle } from "drizzle-orm/d1";
import type { BatchItem } from "drizzle-orm/batch";

/**
 * D1 is async and per-request: build the drizzle handle from the env binding
 * inside each handler (`const db = getDb(c.env.DB)`). No singletons, no
 * pragmas — D1 manages the file, WAL, and foreign keys itself.
 */
export function getDb(d1: D1Database) {
  return drizzle(d1);
}

/** Query-capable surface — accepts the D1 drizzle handle. */
export type Db = ReturnType<typeof getDb>;

/**
 * One atomic transaction across every statement: all of them land or none
 * do. Wraps drizzle's tuple-typed `db.batch` so callers can build the
 * statement list conditionally.
 */
export async function runBatch(
  db: Db,
  statements: BatchItem<"sqlite">[],
): Promise<void> {
  const [first, ...rest] = statements;
  if (!first) throw new Error("runBatch: empty statement list");
  await db.batch([first, ...rest]);
}
