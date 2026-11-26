/**
 * @kataria-syntex/app-core — the business core shared by every shell
 * (web + Electron + the Capacitor Android shell, all in apps/app).
 *
 * Owns: the API client, zustand stores, session read cache + network
 * reachability, error copy, toasts (sink-based), and page-cache invalidation.
 * Renders nothing and touches no DOM — shells configure it at boot via
 * configureCore(adapter) (see adapter.ts).
 */

export {
  configureCore,
  printDocument,
  type Host,
  type CoreStorage,
  type PlatformAdapter,
} from "./adapter";

export { ApiError, api, apiOrigin, setUpdateRequiredHandler } from "./api";

export * from "./operation-registers";
export * from "./pvc-tubes";
export { friendlyError } from "./errors";
export { randomId } from "./id";
export {
  fmtDateTime,
  fmtDay,
  fmtRelativeTime,
  fmtTime,
  type RelativeTime,
} from "./format-date";
export {
  formatReceiptWeight,
  formatReceiptCounts,
  summarizeReceiptWeights,
} from "./receipt-weights";
export * from "./job-work";
export * from "./job-send-create-save";
export {
  RawCreateSaveController,
  type RawCreateSaveContext,
  type RawCreateSaveState,
} from "./raw-create-save";
export {
  RawStockSaveController,
  type RawStockSaveState,
} from "./raw-stock-save";
export { WorkerArrivalSaveController } from "./worker-arrival-save";
export { WorkerSendCompleteSaveController } from "./worker-send-complete-save";
export * from "./worker-responsibility-save";
export * from "./worker-settlement-save";
export {
  configureToasts,
  toastSuccess,
  toastError,
  toastUpdate,
} from "./toast";

// Stores
export { useAuth, type Device } from "./store/auth";

// Offline read cache + network reachability
export { useSync, probeServer } from "./offline/sync-state";
export { useNetworkState } from "./network";

// Page-level module caches (spec.md Section 13): a page module registers its
// cache clear here once, and every account reset invokes it.
export { invalidateDataCaches, registerDataCache } from "./data-caches";

export {
  selectRawEntries,
  registerPeriodBounds,
  selectRecycleItems,
  type RegisterSort,
  type RawEntryFilters,
  type RawEntrySortKey,
  type RecycleFilters,
  type RecycleSortKey,
} from "./registers";

export * from "./order-create-save";
