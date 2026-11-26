import { z } from "zod";
import { isCanonicalUtcTimestamp } from "./stock-operation-core";

const LOWERCASE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
