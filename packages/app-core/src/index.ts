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

export { friendlyError } from "./errors";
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
  type RawCreateSaveError,
  type RawCreateSaveOptions,
  type RawCreateSaveRejection,
  type RawCreateSaveState,
} from "./raw-create-save";
export {
  RawStockSaveController,
  type RawStockSaveContext,
  type RawStockSaveError,
  type RawStockSaveInput,
  type RawStockSaveKind,
  type RawStockSaveOptions,
  type RawStockSaveRejection,
  type RawStockSaveState,
} from "./raw-stock-save";
export * from "./worker-arrival-save";
export * from "./worker-send-complete-save";
export * from "./worker-responsibility-save";
export { configureToasts, toastSuccess, toastError } from "./toast";

// Stores
export { useAuth, type Device, type QrLoginCode } from "./store/auth";
export type {
  CreateStaffInput,
  StaffAccount,
  StaffListResponse,
  UpdateStaffInput,
} from "@kataria-syntex/shared";

// Offline read cache + network reachability
export { useSync, probeServer } from "./offline/sync-state";
export { useNetworkState } from "./network";

// Page-level module caches (spec.md Section 13): a page module registers its
// cache clear here once, and every account reset invokes it.
export { invalidateDataCaches, registerDataCache } from "./data-caches";

export {
  selectRawEntries,
  selectRecycleItems,
  type RegisterSort,
  type RegisterPeriod,
  type RawEntryFilters,
  type RawEntrySortKey,
  type RecycleFilters,
  type RecycleSortKey,
} from "./registers";
