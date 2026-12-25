import { and, asc, eq, lte, or } from "drizzle-orm";
import type { z } from "zod";
import { string, uuid as zodUuid } from "zod";
import { stockOperations } from "../db/stock-operations";
import { changedRows, type Db, type Transaction } from "./db";

const MAX_BYTES = 128 * 1024;
const DAY = 86_400_000;
const EXPIRED_INTENT_MIN_AGE_MS = DAY + 60_000;
const EXPIRED_INTENT_MAX_AGE_MS = 29 * DAY;
const uuid = zodUuid();
const scopeSchema = string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._:/-]*$/);
const userSchema = string()
  .min(1)
  .max(36)
  .regex(/^[a-zA-Z0-9_-]+$/);
const encoder = new TextEncoder();

export class OperationError extends Error {
  constructor(
    public code:
      | "operation_conflict"
      | "operation_expired"
      | "operation_invalid"
      | "operation_corrupt",
    public status = 409,
  ) {
    super(code);
  }
}
type StockOperationIntent = {
  userId: string;
  id: string;
  createdAt: string;
  scope: string;
  payload: unknown;
};

// Only ordinary JSON values are accepted, with deterministic object key ordering.
function canonical(value: unknown): string {
  const seen = new Set<object>();
  let nodes = 0;
  let bytes = 0;
  function add(text: string): string {
    bytes += encoder.encode(text).byteLength;
    if (bytes > MAX_BYTES) throw new OperationError("operation_invalid");
    return text;
  }
  function visit(item: unknown, depth: number): string {
    if (++nodes > 20000 || depth > 32)
      throw new OperationError("operation_invalid");
    if (item === null || typeof item === "boolean" || typeof item === "string")
      return add(JSON.stringify(item));
    if (typeof item === "number" && Number.isFinite(item))
      return add(JSON.stringify(item));
    if (typeof item !== "object" || seen.has(item))
      throw new OperationError("operation_invalid");
    seen.add(item);
    let result: string;
    if (Array.isArray(item)) {
      if (
        Reflect.ownKeys(item).length !== item.length + 1 ||
        Object.keys(item).length !== item.length ||
        Object.values(Object.getOwnPropertyDescriptors(item)).some(
          (d) => !("value" in d),
        )
      )
        throw new OperationError("operation_invalid");
      add("[");
      const parts = item.map((v, index) => {
        if (index > 0) add(",");
        return visit(v, depth + 1);
      });
      add("]");
      result = `[${parts.join(",")}]`;
    } else {
      if (
        Object.getPrototypeOf(item) !== Object.prototype &&
        Object.getPrototypeOf(item) !== null
      )
        throw new OperationError("operation_invalid");
      const descriptors = Object.getOwnPropertyDescriptors(item);
      if (
        Reflect.ownKeys(item).length !== Object.keys(descriptors).length ||
        Object.values(descriptors).some((d) => !d.enumerable || !("value" in d))
      )
        throw new OperationError("operation_invalid");
      add("{");
      const parts = Object.keys(descriptors)
        .sort()
        .map((key, index) => {
          if (index > 0) add(",");
          const encodedKey = add(JSON.stringify(key));
          add(":");
          return `${encodedKey}:${visit(descriptors[key].value, depth + 1)}`;
        });
      add("}");
      result = `{${parts.join(",")}}`;
    }
    seen.delete(item);
    return result;
  }
  return visit(value, 0);
}
function metadata(userId: string, id: string) {
  if (
    !userSchema.safeParse(userId).success ||
    !uuid.safeParse(id).success ||
    id !== id.toLowerCase()
  )
    throw new OperationError("operation_invalid");
}
function decode(text: string | null, version: number): unknown {
  if (
    version !== 1 ||
    text === null ||
    encoder.encode(text).byteLength > MAX_BYTES
  )
    throw new OperationError("operation_corrupt", 500);
  try {
    const value: unknown = JSON.parse(text);
    canonical(value);
    return value;
  } catch {
    throw new OperationError("operation_corrupt", 500);
  }
}
async function hash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** Caller must hold authoritative user, device and session locks from assertBusinessWriteAccess in this transaction. Errors must escape the transaction callback to roll back stock and the operation record together. */
export async function executeStockOperation<T>(
  tx: Transaction,
  intent: StockOperationIntent,
  resultSchema: z.ZodType<T>,
  run: () => Promise<T>,
): Promise<T> {
  metadata(intent.userId, intent.id);
  if (
    !scopeSchema.safeParse(intent.scope).success ||
    typeof intent.createdAt !== "string"
  )
    throw new OperationError("operation_invalid");
  const date = new Date(intent.createdAt);
  const time = date.getTime();
  if (!Number.isFinite(time) || date.toISOString() !== intent.createdAt)
    throw new OperationError("operation_invalid");
  const requestHash = await hash(
    canonical({ scope: intent.scope, payload: intent.payload }),
  );
  const [existing] = await tx
    .select()
    .from(stockOperations)
    .where(
      and(
        eq(stockOperations.userId, intent.userId),
        eq(stockOperations.id, intent.id),
      ),
    )
    .limit(1)
    .for("update");
  if (existing) {
    if (
      existing.createdAt !== intent.createdAt ||
      existing.scope !== intent.scope ||
      existing.requestHash !== requestHash
    )
      throw new OperationError("operation_conflict");
    if (existing.state !== "committed")
      throw new OperationError("operation_corrupt", 500);
    const parsed = resultSchema.safeParse(
      decode(existing.result, existing.resultVersion),
    );
    if (!parsed.success) throw new OperationError("operation_corrupt", 500);
    return parsed.data;
  }
  const now = Date.now();
  if (time < now - DAY || time > now + 60_000)
    throw new OperationError("operation_expired");
  await tx.insert(stockOperations).values({
    userId: intent.userId,
    id: intent.id,
    createdAt: intent.createdAt,
    expiresAt: new Date(Math.max(now, time) + 30 * DAY).toISOString(),
    scope: intent.scope,
    requestHash,
    state: "pending",
    resultVersion: 1,
    result: null,
  });
  const value = await run();
  const parsed = resultSchema.safeParse(value);
  if (!parsed.success) throw new OperationError("operation_invalid");
  const encoded = canonical(parsed.data);
  const updated = await tx
    .update(stockOperations)
    .set({ state: "committed", result: encoded })
    .where(
      and(
        eq(stockOperations.userId, intent.userId),
        eq(stockOperations.id, intent.id),
        eq(stockOperations.state, "pending"),
        eq(stockOperations.requestHash, requestHash),
      ),
    );
  if (changedRows(updated) !== 1)
    throw new OperationError("operation_corrupt", 500);
  return parsed.data;
}

/** The caller must authorize the current user before looking up their own operation record. */
export async function getStockOperation(
  db: Db,
  userId: string,
  id: string,
): Promise<
  | { status: "unknown" }
  | { status: "committed"; scope: string; result: unknown; createdAt: string }
> {
  metadata(userId, id);
  const [row] = await db
    .select()
    .from(stockOperations)
    .where(and(eq(stockOperations.userId, userId), eq(stockOperations.id, id)))
    .limit(1);
  if (!row || row.state === "pending") return { status: "unknown" };
  if (
    row.state !== "committed" ||
    !scopeSchema.safeParse(row.scope).success ||
    !Number.isFinite(Date.parse(row.createdAt)) ||
    new Date(row.createdAt).toISOString() !== row.createdAt
  )
    throw new OperationError("operation_corrupt", 500);
  return {
    status: "committed",
    scope: row.scope,
    result: decode(row.result, row.resultVersion),
    createdAt: row.createdAt,
  };
}

export function isExpiredIntentResolutionWindow(
  createdAt: string,
  now = Date.now(),
): boolean {
  const date = new Date(createdAt);
  const time = date.getTime();
  if (!Number.isFinite(time) || date.toISOString() !== createdAt) return false;
  const age = now - time;
  return age > EXPIRED_INTENT_MIN_AGE_MS && age < EXPIRED_INTENT_MAX_AGE_MS;
}

/** Caller must already hold assertBusinessWriteAccess locks in this transaction so any in-flight create settles first. Never writes stock or operation records. */
export async function resolveStockOperationLookup(
  tx: Transaction,
  userId: string,
  id: string,
  createdAt: string,
): Promise<
  | { status: "unknown" }
  | { status: "not_saved"; createdAt: string }
  | { status: "committed"; scope: string; result: unknown; createdAt: string }
> {
  metadata(userId, id);
  if (!isExpiredIntentResolutionWindow(createdAt)) {
    return getStockOperation(tx, userId, id);
  }
  // TiDB's snapshot can predate a create that committed while we waited for authority locks.
  const [row] = await tx
    .select()
    .from(stockOperations)
    .where(and(eq(stockOperations.userId, userId), eq(stockOperations.id, id)))
    .limit(1)
    .for("update");
  if (!row) return { status: "not_saved", createdAt };
  if (row.state === "pending") return { status: "unknown" };
  if (
    row.state !== "committed" ||
    !scopeSchema.safeParse(row.scope).success ||
    !Number.isFinite(Date.parse(row.createdAt)) ||
    new Date(row.createdAt).toISOString() !== row.createdAt
  )
    throw new OperationError("operation_corrupt", 500);
  return {
    status: "committed",
    scope: row.scope,
    result: decode(row.result, row.resultVersion),
    createdAt: row.createdAt,
  };
}

/** Call only from scheduled maintenance, never from a request hot path. */
export async function cleanupStockOperations(
  db: Db,
  requested = 100,
  now = new Date(),
): Promise<number> {
  const limit = Math.max(1, Math.min(100, Math.trunc(requested) || 100));
  const cutoff = now.toISOString();
  const rows = await db
    .select({ userId: stockOperations.userId, id: stockOperations.id })
    .from(stockOperations)
    .where(lte(stockOperations.expiresAt, cutoff))
    .orderBy(
      asc(stockOperations.expiresAt),
      asc(stockOperations.userId),
      asc(stockOperations.id),
    )
    .limit(limit);
  if (!rows.length) return 0;
  const result = await db
    .delete(stockOperations)
    .where(
      and(
        lte(stockOperations.expiresAt, cutoff),
        or(
          ...rows.map((row) =>
            and(
              eq(stockOperations.userId, row.userId),
              eq(stockOperations.id, row.id),
            ),
          ),
        ),
      ),
    );
  return changedRows(result);
}
