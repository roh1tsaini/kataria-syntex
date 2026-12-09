import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { ApiError } from "@kataria-syntex/app-core/api";
import type {
  WorkerArrivalListCriteria,
  WorkerArrivalPage,
} from "@kataria-syntex/shared/worker-arrival";
import type {
  JobSendListCriteria,
  JobSendStatusFilter,
} from "@kataria-syntex/shared/job-work";
import type { WorkerSendBalanceRecord } from "@kataria-syntex/shared/worker-send-balance";
import {
  fetchJobSend,
  fetchJobSendDetail,
  fetchWorkerArrival,
  listJobSendsPage,
  listWorkerArrivals,
} from "./business-api";
import { masterListQuery } from "./masters-api";
import { appQueryClient } from "./query";

export function workerArrivalsPageQuery(
  account: string | null,
  companyId: string | null,
  criteria: WorkerArrivalListCriteria,
) {
  return infiniteQueryOptions({
    queryKey: ["worker-arrivals", account, companyId, "list", criteria],
    initialPageParam: undefined as
      NonNullable<WorkerArrivalPage["nextCursor"]> | undefined,
    maxPages: 5,
    queryFn: ({ pageParam, signal }) =>
      listWorkerArrivals(companyId ?? "", pageParam, criteria, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    getPreviousPageParam: (page) => page.prevCursor ?? undefined,
  });
}

export function workerArrivalDetailQuery(
  account: string | null,
  companyId: string | null,
  id: string,
) {
  return queryOptions({
    queryKey: ["worker-arrival-detail", account, companyId, id],
    queryFn: ({ signal }) => fetchWorkerArrival(companyId ?? "", id, signal),
  });
}

/**
 * One send, bare, for the arrival form's seeded pick. Named apart from
 * `jobSendDetailQuery` in job-sends-queries.ts, which returns the send with
 * its balance under a different cache key.
 */
export function workerSendQuery(
  account: string | null,
  companyId: string | null,
  id: string,
) {
  return queryOptions({
    queryKey: ["job-work", account, companyId, "send-detail", id],
    queryFn: ({ signal }) => fetchJobSend(companyId ?? "", id, signal),
  });
}

/**
 * Every send one arrival came from, read as one cached query: the sends
 * load in parallel and each single-send read carries its balance, so an
 * arrival with five sources costs five parallel reads and no second
 * balances round trip, and reopening the arrival reads the cache. A send
 * the server reports missing (404) is skipped, exactly as the per-send
 * queries skipped it before; any other failure rejects the whole query so
 * a partial source list is never cached as a successful read.
 */
export function workerArrivalSourcesQuery(
  account: string | null,
  companyId: string | null,
  sendIds: readonly string[],
) {
  const ids = [...new Set(sendIds)].sort();
  return queryOptions({
    queryKey: ["job-work", account, companyId, "arrival-sources", ids],
    enabled: Boolean(account && companyId && ids.length > 0),
    queryFn: async ({ signal }) => {
      const target = companyId ?? "";
      const settled = await Promise.allSettled(
        ids.map((id) => fetchJobSendDetail(target, id, signal)),
      );
      for (const result of settled) {
        if (
          result.status === "rejected" &&
          !(result.reason instanceof ApiError && result.reason.status === 404)
        )
          throw result.reason;
      }
      const sends = settled.flatMap((result) =>
        result.status === "fulfilled" ? [result.value.send] : [],
      );
      const balances: Record<string, WorkerSendBalanceRecord> =
        Object.fromEntries(
          settled.flatMap((result) =>
            result.status === "fulfilled" && result.value.balance
              ? [[result.value.send.id, result.value.balance]]
              : [],
          ),
        );
      return { sends, balances };
    },
  });
}

export function arrivalFormDependenciesQuery(
  account: string | null,
  companyId: string | null,
) {
  return queryOptions({
    queryKey: ["worker-arrival-form-deps", account, companyId],
    queryFn: async ({ signal }) => {
      const [jobs, parties, colors] = await Promise.all([
        listJobSendsPage(
          {
            company: companyId ?? "",
            status: "pending",
            sort: "date",
            direction: "desc",
          },
          undefined,
          signal,
        ),
        // Shared master queries: one cached party and summary-colour
        // download serves every form that opens these lists.
        appQueryClient.fetchQuery(masterListQuery(account, "party")),
        appQueryClient.fetchQuery(
          masterListQuery(account, "color", { summary: true }),
        ),
      ]);
      return {
        sends: jobs.sends,
        masters: [...parties.records, ...colors.records],
      };
    },
  });
}

/** Picker pages are 50 sends; ten pages (500 sends, newest first) bound
 *  the walk so a long closed-send history cannot hold the picker open. */
const ARRIVAL_SEND_CHOICES_MAX_PAGES = 10;

/**
 * Every send one worker has, newest first, read page by page until the
 * cursor runs out (bounded above). The arrival form's Original send picker
 * and its sole-open-send auto-pick need the worker's whole open list, not
 * the newest company-wide page: with more sends open than one page holds,
 * the oldest open send would otherwise be unpickable and "exactly one open"
 * unknowable. Status "all" also offers closed sends, for recovered portions
 * that may reference their original send after it closed.
 *
 * The key nests under "worker-arrivals": every arrival save invalidates
 * that prefix, so a closed or newly created send leaves this picker at
 * once instead of lingering for the stale window.
 */
export function arrivalSendChoicesQuery(
  account: string | null,
  companyId: string | null,
  workerId: string | null,
  status: JobSendStatusFilter,
) {
  return queryOptions({
    queryKey: [
      "worker-arrivals",
      account,
      companyId,
      "send-choices",
      workerId,
      status,
    ],
    enabled: Boolean(account && companyId && workerId),
    queryFn: async ({ signal }) => {
      const criteria: JobSendListCriteria = {
        company: companyId ?? "",
        workerId: workerId ?? "",
        status,
        sort: "date",
        direction: "desc",
      };
      let page = await listJobSendsPage(criteria, undefined, signal);
      const sends = [...page.sends];
      for (
        let fetched = 1;
        page.nextCursor && fetched < ARRIVAL_SEND_CHOICES_MAX_PAGES;
        fetched += 1
      ) {
        if (signal?.aborted) break;
        page = await listJobSendsPage(criteria, page.nextCursor, signal);
        sends.push(...page.sends);
      }
      return { sends };
    },
  });
}
