import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { ColourProgramQuery } from "@kataria-syntex/shared/colour-program";
import type {
  JobSendCursor,
  JobSendListCriteria,
} from "@kataria-syntex/shared/job-work";
import {
  fetchColourProgram,
  fetchJobSend,
  fetchJobStock,
  fetchWorkerQualityLedger,
  fetchWorkerReconciliation,
  listJobSendsPage,
  listMasterRecords,
  listWorkerSendBalances,
} from "./business-api";

export function jobSendsPageQuery(
  account: string | null,
  criteria: JobSendListCriteria,
) {
  return infiniteQueryOptions({
    queryKey: ["job-sends", account, criteria.company, "list", criteria],
    initialPageParam: undefined as JobSendCursor | undefined,
    maxPages: 5,
    queryFn: async ({ pageParam, signal }) => {
      const page = await listJobSendsPage(criteria, pageParam, signal);
      const balances =
        page.sends.length > 0
          ? await listWorkerSendBalances(
              criteria.company,
              page.sends.map((send) => send.id),
              signal,
            )
          : {};
      return { page, balances };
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
      const targetCompany = companyId ?? "";
      const [send, balances] = await Promise.all([
        fetchJobSend(targetCompany, id, signal),
        listWorkerSendBalances(targetCompany, [id], signal),
      ]);
      return {
        send,
        balance: balances[id] ?? null,
      };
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
        listMasterRecords("party", signal),
        // The send form only picks a shade; recipe JSON stays on the server.
        listMasterRecords("color", { summary: true, signal }),
        listMasterRecords("tare_item", signal),
      ]);
      return {
        stock,
        masters: [...parties.records, ...colors.records, ...tare.records],
      };
    },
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
