const LOWERCASE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// ECMAScript's full date range, kept explicit so a malformed value can never
// reach Date.prototype.toISOString (which throws outside it).
const MIN_TIME = -8_640_000_000_000_000;
const MAX_TIME = 8_640_000_000_000_000;

export function isCanonicalUtcTimestamp(value: string): boolean {
  const date = new Date(value);
  const time = date.getTime();
  if (!Number.isSafeInteger(time) || time < MIN_TIME || time > MAX_TIME)
    return false;
  return date.toISOString() === value;
}

/**
 * One stock-write intent reference. The caller creates it once per save
 * intent, reuses the same value for an explicit retry, and never refreshes it
 * behind the user's back. The server owns freshness windows and replay
 * decisions.
 */
export type StockOperationReference = {
  id: string;
  createdAt: string;
};

export function isStockOperationReference(
  value: unknown,
): value is StockOperationReference {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const keys = Object.keys(value);
  if (keys.length !== 2) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    LOWERCASE_UUID.test(record.id) &&
    typeof record.createdAt === "string" &&
    isCanonicalUtcTimestamp(record.createdAt)
  );
}
