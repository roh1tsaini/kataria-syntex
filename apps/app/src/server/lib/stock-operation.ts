import { and, eq, lte } from "drizzle-orm";
import type { z } from "zod";
import { string, uuid as zodUuid } from "zod";
import { stockOperations } from "../db/stock-operations";
import { purgeInBatches, type Database, type Db, type Transaction } from "./db";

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
function decode(text: string): unknown {
  if (encoder.encode(text).byteLength > MAX_BYTES)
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

/**
 * Runs a save once for its reference and answers a repeat with the saved
 * result. Call inside `businessTransaction`: its lock on the user keeps two
 * copies of one save apart, and an error must escape it so that the work and
 * the operation record roll back together.
 */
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
    const parsed = resultSchema.safeParse(decode(existing.result));
    if (!parsed.success) throw new OperationError("operation_corrupt", 500);
    return parsed.data;
  }
  const now = Date.now();
  if (time < now - DAY || time > now + 60_000)
    throw new OperationError("operation_expired");
  const parsed = resultSchema.safeParse(await run());
  if (!parsed.success) throw new OperationError("operation_invalid");
  await tx.insert(stockOperations).values({
    userId: intent.userId,
    id: intent.id,
    createdAt: intent.createdAt,
    expiresAt: new Date(Math.max(now, time) + 30 * DAY).toISOString(),
    scope: intent.scope,
    requestHash,
    result: canonical(parsed.data),
  });
  return parsed.data;
}

type CommittedOperation = {
  status: "committed";
  scope: string;
  result: unknown;
  createdAt: string;
};

/** The caller must authorize the current user before looking up their own operation record. */
export async function getStockOperation(
  db: Db,
  userId: string,
  id: string,
  lock = false,
): Promise<{ status: "unknown" } | CommittedOperation> {
  metadata(userId, id);
  const query = db
    .select()
    .from(stockOperations)
    .where(and(eq(stockOperations.userId, userId), eq(stockOperations.id, id)))
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  if (!row) return { status: "unknown" };
  if (
    !scopeSchema.safeParse(row.scope).success ||
    !Number.isFinite(Date.parse(row.createdAt)) ||
    new Date(row.createdAt).toISOString() !== row.createdAt
  )
    throw new OperationError("operation_corrupt", 500);
  return {
    status: "committed",
    scope: row.scope,
    result: decode(row.result),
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

/** Call inside `businessTransaction`, so a save still on its way settles first. */
export async function resolveStockOperationLookup(
  tx: Transaction,
  userId: string,
  id: string,
  createdAt: string,
): Promise<
  | { status: "unknown" }
  | { status: "not_saved"; createdAt: string }
  | CommittedOperation
> {
  const expired = isExpiredIntentResolutionWindow(createdAt);
  const found = await getStockOperation(tx, userId, id, expired);
  return expired && found.status === "unknown"
    ? { status: "not_saved", createdAt }
    : found;
}

/** Call only from scheduled maintenance, never from a request hot path. */
export function cleanupStockOperations(
  db: Database,
  now = new Date(),
): Promise<number> {
  return purgeInBatches((size) =>
    db
      .delete(stockOperations)
      .where(lte(stockOperations.expiresAt, now.toISOString()))
      .limit(size),
  );
}
