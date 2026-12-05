import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type {
  MasterRegisterCriteria,
  MasterRegisterCursor,
} from "@kataria-syntex/shared/register-page";

export function masterRegisterPageQuery(
  account: string | null,
  kind: MasterKind,
  criteria: MasterRegisterCriteria = { direction: "asc" },
) {
  return infiniteQueryOptions({
    queryKey: ["master-register", account, kind, criteria],
    initialPageParam: undefined as MasterRegisterCursor | undefined,
    maxPages: 5,
    queryFn: async ({ pageParam, signal }) => {
      const query = new URLSearchParams({ direction: criteria.direction });
      if (criteria.q) query.set("q", criteria.q);
      if (pageParam) query.set("cursor", JSON.stringify(pageParam));
      return {
        kind,
        ...(await api<{
          records: MasterRecord[];
          recipeCounts: Record<string, number>;
          count: number;
          total: number;
          nextCursor: MasterRegisterCursor | null;
          prevCursor?: MasterRegisterCursor | null;
        }>(`/masters/${kind}/register?${query}`, { signal })),
      };
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    getPreviousPageParam: (page) => page.prevCursor ?? undefined,
  });
}

export function masterDetailQuery(
  account: string | null,
  kind: MasterKind,
  id: string,
) {
  return queryOptions({
    queryKey: ["master-detail", account, kind, id],
    queryFn: ({ signal }) =>
      api<{ record: MasterRecord }>(
        `/masters/${kind}/${encodeURIComponent(id)}`,
        { signal },
      ),
  });
}
