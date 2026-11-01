import { QueryClient } from "@tanstack/react-query";
import { registerDataCache } from "@kataria-syntex/app-core";

export const appQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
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
