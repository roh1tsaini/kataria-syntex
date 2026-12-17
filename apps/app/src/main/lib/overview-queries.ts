import {
  infiniteQueryOptions,
  queryOptions,
  type InfiniteData,
} from "@tanstack/react-query";
import type {
  OverviewCursor,
  OverviewLane,
  OverviewLanePage,
  OverviewResponse,
} from "@kataria-syntex/shared/overview";
import { fetchOverview, fetchOverviewLane } from "@/lib/business-api";
import { appQueryClient } from "@/lib/query";

export const overviewKeys = {
  all: ["overview"] as const,
  scoped: (account: string | null, companyId: string | null) =>
    ["overview", account, companyId] as const,
  initial: (account: string | null, companyId: string | null, q: string) =>
    ["overview", account, companyId, "initial", q] as const,
  lane: (
    account: string | null,
    companyId: string | null,
    lane: OverviewLane,
    q: string,
  ) => ["overview", account, companyId, "lane", lane, q] as const,
};

/**
 * Marks every Home overview lane for one account and company stale, so the
 * next Home visit reads the counts this write changed.
 *
 * Call this from a write or refresh path instead of naming a key by hand: the
 * lane keys carry the account and company inside the prefix, so a guessed key
 * matches nothing and Home keeps showing the old totals.
 */
export async function invalidateOverviewQueries(
  account: string | null,
  companyId: string | null,
): Promise<void> {
  if (!account || !companyId) return;
  await appQueryClient.invalidateQueries({
    queryKey: overviewKeys.scoped(account, companyId),
  });
}

export function toOverviewLaneSeed(
  lane: OverviewLane,
  data: OverviewResponse,
): OverviewLanePage | null {
  if (lane === "orders") {
    if (!data.orders || data.summary.ordersCount === null) return null;
    return {
      lane: "orders",
      count: data.summary.ordersCount,
      orders: data.orders,
    };
  }
  if (lane === "packing") {
    if (!data.packing || data.summary.packingCount === null) return null;
    return {
      lane: "packing",
      count: data.summary.packingCount,
      packing: data.packing,
    };
  }
  if (!data.challans || data.summary.challansCount === null) return null;
  return {
    lane: "challans",
    count: data.summary.challansCount,
    challans: data.challans,
  };
}

export function overviewInitialQuery(
  account: string | null,
  companyId: string | null,
  q: string,
) {
  return queryOptions({
    queryKey: overviewKeys.initial(account, companyId, q),
    queryFn: async ({ signal }) => {
      const data = await fetchOverview(companyId ?? "", q || undefined, signal);
      for (const lane of ["orders", "packing", "challans"] as const) {
        const seed = toOverviewLaneSeed(lane, data);
        if (!seed) continue;
        const laneKey = overviewKeys.lane(account, companyId, lane, q);
        const existing =
          appQueryClient.getQueryData<InfiniteData<OverviewLanePage>>(laneKey);
        // A lane the user already scrolled keeps its loaded batches: only
        // an untouched lane takes the seed, so a refetch never shrinks a
        // column under the reader. A new search term keys a fresh lane.
        if (existing && existing.pages.length > 1) continue;
        appQueryClient.setQueryData(laneKey, {
          pages: [seed],
          pageParams: [undefined],
        });
      }
      return data;
    },
  });
}

export function overviewLaneInfiniteQuery(
  account: string | null,
  companyId: string | null,
  lane: OverviewLane,
  q: string,
) {
  return infiniteQueryOptions({
    queryKey: overviewKeys.lane(account, companyId, lane, q),
    queryFn: ({ pageParam, signal }) =>
      fetchOverviewLane(companyId ?? "", lane, {
        q: q || undefined,
        cursor: pageParam,
        signal,
      }),
    initialPageParam: undefined as OverviewCursor | undefined,
    getNextPageParam: (lastPage: OverviewLanePage) => {
      const slice =
        lastPage.lane === "orders"
          ? lastPage.orders
          : lastPage.lane === "packing"
            ? lastPage.packing
            : lastPage.challans;
      return slice?.nextCursor ?? undefined;
    },
    getPreviousPageParam: (firstPage: OverviewLanePage) => {
      const slice =
        firstPage.lane === "orders"
          ? firstPage.orders
          : firstPage.lane === "packing"
            ? firstPage.packing
            : firstPage.challans;
      return slice?.prevCursor ?? undefined;
    },
    maxPages: 5,
  });
}
