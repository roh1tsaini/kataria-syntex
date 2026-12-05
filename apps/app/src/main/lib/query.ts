import { QueryClient } from "@tanstack/react-query";
import { registerDataCache } from "@kataria-syntex/app-core/data-caches";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";

export function registerAccountKey(user: AuthUser | null) {
  return user
    ? JSON.stringify([
        user.id,
        user.permissionVersion,
        user.workRole?.id,
        user.workRole?.version,
      ])
    : null;
}

// Register data is written by a person, so a page reopened a couple of minutes
// later shows the rows it just saw instead of a fresh request — refreshes
// happen on save (setQueryData/invalidate) and on a foreground session change.
// Nothing outlives the account: registerDataCache below wipes every
// account-scoped query on logout and on an account switch, so a longer
// retention window can never leak one account's rows into another's session.
export const appQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2 * 60_000,
      gcTime: 15 * 60_000,
      retry: false,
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
