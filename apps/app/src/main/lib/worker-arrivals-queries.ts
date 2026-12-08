import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type {
  WorkerArrivalListCriteria,
  WorkerArrivalPage,
} from "@kataria-syntex/shared/worker-arrival";
import {
  fetchJobSend,
  fetchWorkerArrival,
  listJobSendsPage,
  listMasterRecords,
  listWorkerArrivals,
} from "./business-api";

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

export function jobSendDetailQuery(
  account: string | null,
  companyId: string | null,
  id: string,
) {
  return queryOptions({
    queryKey: ["job-work", account, companyId, "send-detail", id],
    queryFn: ({ signal }) => fetchJobSend(companyId ?? "", id, signal),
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
        listMasterRecords("party", signal),
        // The arrival form only picks a shade; recipe JSON stays on the server.
        listMasterRecords("color", { summary: true, signal }),
      ]);
      return {
        sends: jobs.sends,
        masters: [...parties.records, ...colors.records],
      };
    },
  });
}
