import { infiniteQueryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import type { HistoryPage, HistoryQuery } from "@kataria-syntex/shared/history";

export type HistoryCriteria = Omit<HistoryQuery, "cursor">;

function readHistory(
  criteria: HistoryCriteria,
  cursor: string | undefined,
  signal: AbortSignal,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...criteria, cursor }))
    if (value) params.set(key, value);
  const query = params.size ? `?${params.toString()}` : "";
  return api<HistoryPage>(`/history${query}`, { signal });
}

export function historyPageQuery(
  account: string | null,
  criteria: HistoryCriteria,
) {
  return infiniteQueryOptions({
    queryKey: ["history", account, criteria] as const,
    queryFn: ({ pageParam, signal }) =>
      readHistory(criteria, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    // Other people change records, so a visit reads again. The short window
    // lets the read a hover started serve the page it opens.
    staleTime: 2_000,
  });
}
