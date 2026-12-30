import { QueryClient, type QueryKey } from "@tanstack/react-query";
import { ApiError } from "@kataria-syntex/app-core/api";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";

const accountKeyCache = new WeakMap<AuthUser, string>();

/**
 * The account scope every query key carries. Cached on the user object: the
 * auth store replaces that object when the profile changes and keeps the
 * same object otherwise, so a WeakMap hit can never describe a stale
 * account version while selectors stop stringifying on every update.
 */
export function registerAccountKey(user: AuthUser | null) {
  if (!user) return null;
  let key = accountKeyCache.get(user);
  if (key === undefined) {
    key = JSON.stringify([user.id, user.authVersion]);
    accountKeyCache.set(user, key);
  }
  return key;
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
      // A page opened earlier in the day shows its last rows at once and
      // refreshes them behind the scenes.
      gcTime: 60 * 60_000,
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

/**
 * Keeps the rows on screen while a search, a filter or a sort asks for new
 * ones, but only for the same list. Another tab, list or company never shows
 * the old one's rows under its own heading: it shows its own loading frame.
 */
export function keepRowsWhen(sameList: (queryKey: QueryKey) => boolean) {
  return <T>(
    previous: T | undefined,
    query: { queryKey: QueryKey } | undefined,
  ): T | undefined =>
    query && sameList(query.queryKey) ? previous : undefined;
}
