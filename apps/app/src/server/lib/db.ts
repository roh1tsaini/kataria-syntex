import { drizzle } from "drizzle-orm/tidb-serverless";
import type { Env } from "../env";

/** Build a stateless HTTP client from this request's private Worker binding. */
export function getDb(env: Pick<Env, "DATABASE_URL">) {
  if (!env.DATABASE_URL) throw new Error("database_not_configured");
  try {
    const url = new URL(env.DATABASE_URL);
    if (url.protocol !== "mysql:" || !url.hostname || url.pathname.length <= 1)
      throw new Error("invalid_database_url");
    return drizzle({ connection: { url: env.DATABASE_URL } });
  } catch {
    // URL/driver configuration errors must never log the private input URL.
    throw new Error("invalid_database_url");
  }
}

export type Database = ReturnType<typeof getDb>;
/** Shared query surface accepted by both the database and its transactions. */
export type Db = Pick<Database, "select" | "insert" | "update" | "delete">;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Keep driver result handling out of auth and business modules. */
export function changedRows(result: { rowsAffected?: number | null }): number {
  return result.rowsAffected ?? 0;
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
