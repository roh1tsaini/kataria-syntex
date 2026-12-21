import { infiniteQueryOptions } from "@tanstack/react-query";
import type {
  RecycleBinCriteria,
  RecycleBinCursor,
} from "@kataria-syntex/shared/recycle-bin";
import { listRecycleBin } from "@/lib/business-api";

export const recycleBinKeys = {
  all: ["recycle-bin"] as const,
  page: (account: string | null, criteria: RecycleBinCriteria) =>
    ["recycle-bin", account, criteria.company, "page", criteria] as const,
};

export function recycleBinPageQuery(
  account: string | null,
  criteria: RecycleBinCriteria,
) {
  return infiniteQueryOptions({
    queryKey: recycleBinKeys.page(account, criteria),
    queryFn: ({ pageParam, signal }) =>
      listRecycleBin(criteria, pageParam, signal),
    initialPageParam: undefined as RecycleBinCursor | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    getPreviousPageParam: (firstPage) => firstPage.prevCursor ?? undefined,
    maxPages: 5,
  });
}
