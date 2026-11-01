import { z } from "zod";

const LOWERCASE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// ECMAScript's full date range, kept explicit so a malformed value can never
// reach Date.prototype.toISOString (which throws outside it).
const MIN_TIME = -8_640_000_000_000_000;
const MAX_TIME = 8_640_000_000_000_000;

function isCanonicalUtcTimestamp(value: string): boolean {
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
export const stockOperationReferenceSchema = z.strictObject({
  id: z.uuid().regex(LOWERCASE_UUID, "Expected a lowercase canonical UUID."),
  createdAt: z
    .string()
    .refine(isCanonicalUtcTimestamp, "Expected a canonical UTC ISO timestamp."),
});
export type StockOperationReference = z.infer<
  typeof stockOperationReferenceSchema
>;
