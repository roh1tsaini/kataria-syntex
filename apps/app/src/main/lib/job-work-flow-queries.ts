/**
 * TanStack Query keys, options and invalidation helpers for the new Job Work
 * flow, Order rows register, and Tracker views.
 */
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import {
  listJobWorkLots,
  listJobWorkRejects,
  listJobWorkWorkers,
  listOrderRows,
  readJobWorkRecord,
  readNextJobWorkNumbers,
  readPastCones,
  readTracker,
} from "@kataria-syntex/app-core/job-work-flow";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type {
  JobWorkLotCursor,
  JobWorkLotsQuery,
  OrderRowCursor,
  OrderRowItem,
  OrderRowRegisterQuery,
  TrackerCursor,
  TrackerQuery,
} from "@kataria-syntex/shared/job-work-flow";
import { appQueryClient, registerAccountKey } from "./query";

const flowQueryKeys = {
  all: ["job-work-flow"] as const,
  nextNumbers: (account: string | null, company: string) =>
    ["job-work-flow", account, company, "next-numbers"] as const,
  pastCones: (
    account: string | null,
    company: string,
    denier?: string,
    worker?: string,
  ) =>
    [
      "job-work-flow",
      account,
      company,
      "past-cones",
      denier ?? "",
      worker ?? "",
    ] as const,
  record: (account: string | null, company: string, id: string) =>
    ["job-work-flow", account, company, "record", id] as const,
  lots: (account: string | null, criteria: Omit<JobWorkLotsQuery, "cursor">) =>
    ["job-work-flow", account, criteria.company, "lots", criteria] as const,
  workers: (account: string | null, company: string) =>
    ["job-work-flow", account, company, "workers"] as const,
  rejects: (account: string | null, company: string) =>
    ["job-work-flow", account, company, "rejects"] as const,
  orderRows: (
    account: string | null,
    criteria: Omit<OrderRowRegisterQuery, "cursor">,
  ) => ["orders", account, criteria.company, "rows", criteria] as const,
  tracker: (account: string | null, criteria: Omit<TrackerQuery, "cursor">) =>
    ["tracker", account, criteria.company, criteria] as const,
};

export function nextJobWorkNumbersQuery(
  account: string | null,
  company: string,
) {
  return queryOptions({
    queryKey: flowQueryKeys.nextNumbers(account, company),
    queryFn: ({ signal }) => readNextJobWorkNumbers(company, signal),
    staleTime: 10_000,
  });
}

export function pastConesQuery(
  account: string | null,
  company: string,
  filters: { denier?: string; worker?: string } = {},
) {
  return queryOptions({
    queryKey: flowQueryKeys.pastCones(
      account,
      company,
      filters.denier,
      filters.worker,
    ),
    queryFn: ({ signal }) => readPastCones(company, filters, signal),
    staleTime: 60_000,
  });
}

export function jobWorkRecordDetailQuery(
  account: string | null,
  company: string,
  id: string,
) {
  return queryOptions({
    queryKey: flowQueryKeys.record(account, company, id),
    queryFn: ({ signal }) => readJobWorkRecord(company, id, signal),
  });
}

export function jobWorkLotsQuery(
  account: string | null,
  criteria: Omit<JobWorkLotsQuery, "cursor">,
) {
  return infiniteQueryOptions({
    queryKey: flowQueryKeys.lots(account, criteria),
    initialPageParam: undefined as JobWorkLotCursor | undefined,
    maxPages: 5,
    queryFn: ({ pageParam, signal }) =>
      listJobWorkLots(criteria, pageParam, signal),
    getNextPageParam: (page) => page.next ?? undefined,
  });
}

/** True when a cached lots query belongs to the same account, company and tab. */
export function sameJobWorkLotsList(
  queryKey: readonly unknown[],
  account: string | null,
  company: string,
  state: JobWorkLotsQuery["state"],
): boolean {
  const criteria = queryKey[4];
  return (
    queryKey[0] === "job-work-flow" &&
    queryKey[1] === account &&
    queryKey[2] === company &&
    queryKey[3] === "lots" &&
    typeof criteria === "object" &&
    criteria !== null &&
    "state" in criteria &&
    criteria.state === state
  );
}

/** True when a cached Tracker query belongs to the same account, company and tab. */
export function sameTrackerTab(
  queryKey: readonly unknown[],
  account: string | null,
  company: string,
  tab: TrackerQuery["tab"],
): boolean {
  const criteria = queryKey[3];
  return (
    queryKey[0] === "tracker" &&
    queryKey[1] === account &&
    queryKey[2] === company &&
    typeof criteria === "object" &&
    criteria !== null &&
    "tab" in criteria &&
    criteria.tab === tab
  );
}

export function jobWorkWorkersQuery(account: string | null, company: string) {
  return queryOptions({
    queryKey: flowQueryKeys.workers(account, company),
    queryFn: ({ signal }) => listJobWorkWorkers(company, signal),
  });
}

export function jobWorkRejectsQuery(account: string | null, company: string) {
  return queryOptions({
    queryKey: flowQueryKeys.rejects(account, company),
    queryFn: ({ signal }) => listJobWorkRejects(company, signal),
  });
}

export function orderRowsQuery(
  account: string | null,
  criteria: Omit<OrderRowRegisterQuery, "cursor">,
) {
  return infiniteQueryOptions({
    queryKey: flowQueryKeys.orderRows(account, criteria),
    initialPageParam: undefined as OrderRowCursor | undefined,
    maxPages: 5,
    queryFn: ({ pageParam, signal }) =>
      listOrderRows(criteria, pageParam, signal),
    getNextPageParam: (page) => page.next ?? undefined,
  });
}

export function trackerQuery(
  account: string | null,
  criteria: Omit<TrackerQuery, "cursor">,
) {
  return infiniteQueryOptions({
    queryKey: flowQueryKeys.tracker(account, criteria),
    initialPageParam: undefined as TrackerCursor | undefined,
    maxPages: 5,
    queryFn: ({ pageParam, signal }) =>
      readTracker(criteria, pageParam, signal),
    getNextPageParam: (page) => page.next ?? undefined,
  });
}

export const HOME_LANE_LIMIT = 5;

/**
 * Home reads the three live order-row needs (`to_send`, `at_worker`, `ready`),
 * sorted earliest due date first. Reusing `orderRowsQuery` keeps Home in sync
 * with Orders, Job Work, and Challans automatically after any write.
 */
export function homeLaneQuery(
  account: string | null,
  companyId: string,
  needs: "to_send" | "at_worker" | "ready",
) {
  return orderRowsQuery(account, {
    company: companyId,
    needs,
    sort: "due",
    direction: "asc",
  });
}

/**
 * Invalidates all caches touched by a job work, return, reject, order or
 * delivery write.
 */
export async function invalidateFlowQueries(company?: string) {
  const account = registerAccountKey(useAuth.getState().user);
  const datasets = new Set([
    "job-work-flow",
    "operations",
    "orders",
    "tracker",
  ]);
  await Promise.all([
    appQueryClient.invalidateQueries({
      predicate: ({ queryKey: [dataset, owner, firm] }) =>
        typeof dataset === "string" &&
        datasets.has(dataset) &&
        owner === account &&
        (!company || firm === company),
    }),
    appQueryClient.invalidateQueries({
      queryKey: ["recycle-bin", account],
    }),
  ]);
}

/** The named order rows in the order asked for, finished and cancelled ones
 *  included. */
export async function loadOrderRowsByIds(
  companyId: string,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<OrderRowItem[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return [];
  const found = new Map<string, OrderRowItem>();
  for (let start = 0; start < unique.length; start += 200) {
    const chunk = unique.slice(start, start + 200);
    const result = await listOrderRows(
      { company: companyId, ids: chunk, sort: "date", direction: "desc" },
      undefined,
      signal,
    );
    for (const row of result.rows) {
      found.set(row.id.toLowerCase(), row);
    }
  }
  return ids
    .map((id) => found.get(id.toLowerCase()))
    .filter((row): row is OrderRowItem => Boolean(row));
}
