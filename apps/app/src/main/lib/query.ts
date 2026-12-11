import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "@kataria-syntex/app-core/api";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";

const accountKeyCache = new WeakMap<AuthUser, string>();

/**
 * The account scope every query key carries. Cached on the user object: the
 * auth store replaces that object when the profile changes and keeps the
 * same object otherwise, so a WeakMap hit can never describe a stale
 * permission version while selectors stop stringifying on every update.
 */
export function registerAccountKey(user: AuthUser | null) {
  if (!user) return null;
  let key = accountKeyCache.get(user);
  if (key === undefined) {
    key = JSON.stringify([
      user.id,
      user.permissionVersion,
      user.workRole?.id,
      user.workRole?.version,
    ]);
    accountKeyCache.set(user, key);
  }
  return key;
}

/**
 * The colon-joined scope a register caches its facets under: the account or
 * user id plus the active company. Written once here because a cache key that
 * spells its own separator and null fallback can silently stop matching.
 */
export function registerScopeKey(
  account: string | null | undefined,
  companyId: string | null,
): string {
  return `${account ?? ""}:${companyId ?? ""}`;
}

// Register data is written by a person, so a page reopened a minute later
// shows the rows it just saw instead of a fresh request: refreshes
// happen on save (setQueryData/invalidate) and on a foreground session change.
// Nothing outlives the account: registerDataCache below wipes every
// account-scoped query on logout and on an account switch, so a longer
// retention window can never leak one account's rows into another's session.
export const appQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      // A dropped packet is not a dead server: one silent retry keeps a
      // read from failing on a factory Wi-Fi edge. A timeout is excluded:
      // the read already waited its full budget once, so an automatic retry
      // would double the worst-case wait before any error shows. Writes
      // never retry (mutations below stay at no retry).
      retry: (count, error) =>
        count < 1 &&
        error instanceof ApiError &&
        error.isNetworkError &&
        error.code !== "timeout",
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      networkMode: "always",
    },
    mutations: { retry: false, networkMode: "always" },
  },
});
registerDataCache(() => {
  void appQueryClient.cancelQueries().catch(() => undefined);
  appQueryClient.clear();
});
