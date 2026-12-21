/**
 * @kataria-syntex/app-core: the business core shared by every shell
 * (web + Electron + the Capacitor Android shell, all in apps/app).
 *
 * Owns: the API client, zustand stores, session read cache + network
 * reachability, error copy, toasts (sink-based), and page-cache invalidation.
 * Renders nothing and touches no DOM; shells configure it at boot via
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
  registerPeriodBounds,
  registerPeriodActive,
  registerPeriodParts,
  makeCustomRegisterPeriod,
  selectRecycleItems,
  type RegisterSort,
  type RegisterPeriod,
  type RecycleFilters,
  type RecycleSortKey,
} from "./registers";

export * from "./order-create-save";
