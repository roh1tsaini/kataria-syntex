import { drizzle } from "drizzle-orm/tidb-serverless";
import type { Env } from "../env";

/**
 * One HTTP client per isolate instead of one per request. The entry is keyed by
 * the connection URL and by the `fetch` implementation in force when it was
 * built: a test that spies on `globalThis.fetch` therefore gets a fresh client
 * for its own stub, while production reuses a single client for the isolate's
 * lifetime. Transactions are unaffected: Drizzle opens them on their own
 * connection, so no request ever shares a transaction.
 */
const CLIENT_CACHE_LIMIT = 8;
type Client = ReturnType<typeof drizzle>;
type CachedClient = { url: string; fetch: typeof fetch; db: Client };
const clients: CachedClient[] = [];
const validatedUrls = new Set<string>();

/** Build a stateless HTTP client from this request's private Worker binding. */
export function getDb(env: Pick<Env, "DATABASE_URL">): Client {
  if (!env.DATABASE_URL) throw new Error("database_not_configured");
  const url = env.DATABASE_URL;
  const currentFetch = globalThis.fetch;
  for (const entry of clients)
    if (entry.url === url && entry.fetch === currentFetch) return entry.db;
  if (!validatedUrls.has(url)) {
    try {
      const parsed = new URL(url);
      if (
        parsed.protocol !== "mysql:" ||
        !parsed.hostname ||
        parsed.pathname.length <= 1
      )
        throw new Error("invalid_database_url");
    } catch {
      // URL errors must never log the private input URL.
      throw new Error("invalid_database_url");
    }
    if (validatedUrls.size >= CLIENT_CACHE_LIMIT) validatedUrls.clear();
    validatedUrls.add(url);
  }
  try {
    const db = drizzle({ connection: { url } });
    if (clients.length >= CLIENT_CACHE_LIMIT) clients.shift();
    clients.push({ url, fetch: currentFetch, db });
    return db;
  } catch {
    throw new Error("invalid_database_url");
  }
}

export type Database = Client;
/** Shared query surface accepted by both the database and its transactions. */
export type Db = Pick<Database, "select" | "insert" | "update" | "delete">;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Independent reads, together on the database and one by one inside a
 * transaction, which cannot run two statements at once over HTTP.
 */
export async function readTogether<T extends readonly unknown[] | []>(
  db: Db,
  reads: T,
): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  if (!("rollback" in db)) return Promise.all(reads);
  // A query starts only when it is awaited.
  const results: unknown[] = [];
  for (const read of reads) results.push(await read);
  return results as { -readonly [K in keyof T]: Awaited<T[K]> };
}

/** Keep driver result handling out of auth and business modules. */
export function changedRows(result: { rowsAffected?: number | null }): number {
  return result.rowsAffected ?? 0;
}

const PURGE_BATCH = 500;
const PURGE_BATCHES = 4;

/**
 * Scheduled maintenance only: repeats a bounded delete until a batch comes back
 * short. The cap keeps one daily run inside the Worker's subrequest limit; a
 * larger backlog continues on the next run.
 */
export async function purgeInBatches(
  remove: (size: number) => Promise<{ rowsAffected?: number | null }>,
): Promise<number> {
  let removed = 0;
  for (let batch = 0; batch < PURGE_BATCHES; batch++) {
    const count = changedRows(await remove(PURGE_BATCH));
    removed += count;
    if (count < PURGE_BATCH) break;
  }
  return removed;
}

/** Drizzle wraps driver errors; never depend on a message containing SQL/data. */
export function isDuplicateKey(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (
    ("code" in error && error.code === "ER_DUP_ENTRY") ||
    ("errno" in error && error.errno === 1062) ||
    ("details" in error &&
      typeof error.details === "object" &&
      error.details !== null &&
      "code" in error.details &&
      (error.details.code === "1062" || error.details.code === "ER_DUP_ENTRY"))
  )
    return true;
  return error.cause !== undefined && error.cause !== error
    ? isDuplicateKey(error.cause)
    : false;
}
