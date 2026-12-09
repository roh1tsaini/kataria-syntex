import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { ColourProgramQuery } from "@kataria-syntex/shared/colour-program";
import type {
  JobSendCursor,
  JobSendListCriteria,
} from "@kataria-syntex/shared/job-work";
import {
  fetchColourProgram,
  fetchColourProgramEntry,
  fetchJobSendDetail,
  fetchJobStock,
  fetchWorkerQualityLedger,
  fetchWorkerReconciliation,
  listJobSendsPage,
} from "./business-api";
import { masterListQuery } from "./masters-api";
import { appQueryClient } from "./query";

export function jobSendsPageQuery(
  account: string | null,
  criteria: JobSendListCriteria,
) {
  return infiniteQueryOptions({
    queryKey: ["job-sends", account, criteria.company, "list", criteria],
    initialPageParam: undefined as JobSendCursor | undefined,
    maxPages: 5,
    // Balances arrive with the page itself, so each batch is one request.
    queryFn: async ({ pageParam, signal }) => {
      const page = await listJobSendsPage(criteria, pageParam, signal);
      return { page, balances: page.balances };
    },
    getNextPageParam: (entry) => entry.page.nextCursor ?? undefined,
    getPreviousPageParam: (entry) => entry.page.prevCursor ?? undefined,
  });
}

export function jobSendDetailQuery(
  account: string | null,
  companyId: string | null,
  id: string,
) {
  return queryOptions({
    queryKey: ["job-sends", account, companyId, "detail", id],
    queryFn: async ({ signal }) => {
      const { send, balance } = await fetchJobSendDetail(
        companyId ?? "",
        id,
        signal,
      );
      return { send, balance };
    },
  });
}

export function jobSendFormDependenciesQuery(
  account: string | null,
  companyId: string | null,
) {
  return queryOptions({
    queryKey: ["job-sends", account, companyId, "form-deps"],
    queryFn: async ({ signal }) => {
      const [stock, parties, colors, tare] = await Promise.all([
        fetchJobStock(companyId ?? "", signal),
        // Party, colour and tare lists are the shared master queries, so
        // every form opening them shares one cached download per shape.
        appQueryClient.fetchQuery(masterListQuery(account, "party")),
        appQueryClient.fetchQuery(
          masterListQuery(account, "color", { summary: true }),
        ),
        appQueryClient.fetchQuery(masterListQuery(account, "tare_item")),
      ]);
      return {
        stock,
        masters: [...parties.records, ...colors.records, ...tare.records],
      };
    },
  });
}

/** One colour-program entry by id, under the list's prefix so the
 *  register refresh invalidates it together with the lists. */
export function colourProgramEntryQuery(
  account: string | null,
  companyId: string | null,
  id: string,
) {
  return queryOptions({
    queryKey: ["job-work", account, companyId, "colour-program", "entry", id],
    enabled: Boolean(account && companyId && id),
    queryFn: ({ signal }) =>
      fetchColourProgramEntry(companyId ?? "", id, signal),
  });
}

export function workerQualityLedgerQuery(
  account: string | null,
  companyId: string | null,
  workerId: string | null,
) {
  return queryOptions({
    queryKey: ["job-work", account, companyId, "worker-ledger", workerId],
    queryFn: ({ signal }) =>
      fetchWorkerQualityLedger(companyId ?? "", workerId ?? "", signal),
  });
}

export function colourProgramListQuery(
  account: string | null,
  criteria: ColourProgramQuery,
) {
  return queryOptions({
    queryKey: [
      "job-work",
      account,
      criteria.company,
      "colour-program",
      criteria,
    ],
    queryFn: ({ signal }) => fetchColourProgram(criteria, signal),
  });
}

export function workerReconciliationQuery(
  account: string | null,
  companyId: string | null,
  month: string,
  workerId?: string,
) {
  return queryOptions({
    queryKey: [
      "job-work",
      account,
      companyId,
      "reconciliation",
      month,
      workerId ?? "",
    ],
    enabled: Boolean(account && companyId && month),
    queryFn: ({ signal }) =>
      fetchWorkerReconciliation(companyId ?? "", month, workerId, signal),
  });
}
