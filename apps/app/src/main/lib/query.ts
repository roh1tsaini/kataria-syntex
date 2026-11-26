import { QueryClient } from "@tanstack/react-query";
import { registerDataCache } from "@kataria-syntex/app-core";
import type { AuthUser } from "@kataria-syntex/shared";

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

export const appQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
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
