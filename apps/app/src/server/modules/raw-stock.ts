import { resolveRawStockSummary } from "@kataria-syntex/shared/raw-stock";
import type {
  RawStockCheckSnapshot,
  RawStockSummary,
} from "@kataria-syntex/shared/raw-stock";
import { batches } from "../db/schema";

export {
  appendRawStockEvidence,
  loadLatestRawStockChecks,
  loadLockedRawStockCheck,
} from "../db/raw-stock-evidence";

export type RawStockBatch = Pick<
  typeof batches.$inferSelect,
  | "stockRevision"
  | "kg"
  | "allocatedKg"
  | "allMaterialMoved"
  | "quantityReviewRequired"
>;

/** Resolve a batch row with its latest retained physical observation. */
export function resolveBatchRawStockSummary(
  batch: RawStockBatch,
  latestCheck: RawStockCheckSnapshot | null,
): RawStockSummary {
  return resolveRawStockSummary({
    stockRevision: batch.stockRevision,
    receiptKg: batch.kg,
    allocatedKg: batch.allocatedKg,
    allMaterialMoved: batch.allMaterialMoved !== 0,
    quantityReviewRequired: batch.quantityReviewRequired !== 0,
    latestCheck,
  });
}
