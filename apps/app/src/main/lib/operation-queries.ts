import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
} from "@tanstack/react-query";
import {
  closeJobWorkSend,
  listChallanDrafts,
  listOperationRegister,
  listOperationStock,
  readChallanDraft,
  readNextJobWorkSendNumber,
  readOperationRecord,
  type OperationCursor,
  type OperationRegisterCriteria,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type {
  ChallanDraftRecord,
  JobWorkSendClose,
} from "@kataria-syntex/shared/packing-challan";
import type { OperationKind } from "@kataria-syntex/shared/packing-challan-core";
import { invalidateAnalysisQueries } from "./analysis-queries";
import { appQueryClient, registerAccountKey } from "./query";

export function operationRegisterQueryOptions<K extends OperationKind>(
  account: string | null,
  kind: K,
  criteria: OperationRegisterCriteria[K],
) {
  return infiniteQueryOptions({
    queryKey: ["operations", account, criteria.company, kind, "list", criteria],
    initialPageParam: undefined as OperationCursor | undefined,
    maxPages: 5,
    queryFn: ({ signal, pageParam }) =>
      listOperationRegister(kind, criteria, pageParam, signal),
    getNextPageParam: (page) => page.next ?? undefined,
  });
}

export function useOperationRegister<K extends OperationKind>(
  kind: K,
  company: string | null,
  criteria: Omit<OperationRegisterCriteria[K], "company">,
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const full = {
    ...criteria,
    company: company ?? "",
  } as OperationRegisterCriteria[K];
  return useInfiniteQuery({
    ...operationRegisterQueryOptions(account, kind, full),
    enabled: Boolean(account && company),
    placeholderData: (previous, query) =>
      query?.queryKey[1] === account &&
      query?.queryKey[2] === (company ?? "") &&
      query?.queryKey[3] === kind
        ? previous
        : undefined,
  });
}

export function useOperationRecord<K extends OperationKind>(
  kind: K,
  company: string | null,
  id: string | null,
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useQuery({
    queryKey: ["operations", account, company, kind, id],
    enabled: Boolean(account && company && id),
    queryFn: ({ signal }) =>
      readOperationRecord(kind, company ?? "", id ?? "", signal),
  });
}

/**
 * Stock choices for one operation kind. The third argument is the stock
 * search text, or a boolean `enabled` flag for callers that only switch the
 * read on and off; `recordId` keeps the edited record's own boxes in the pool.
 */
export function useOperationStock(
  kind: OperationKind,
  company: string,
  searchOrEnabled: string | boolean = true,
  recordId?: string,
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const search =
    typeof searchOrEnabled === "string" ? searchOrEnabled.trim() : "";
  const enabled = typeof searchOrEnabled === "boolean" ? searchOrEnabled : true;
  return useQuery({
    queryKey: [
      "operations",
      account,
      company,
      kind,
      "stock",
      search,
      recordId ?? "",
    ],
    enabled: Boolean(account && company && enabled),
    queryFn: ({ signal }) =>
      listOperationStock(kind, company, search || undefined, recordId, signal),
  });
}

/** Server-stored challan drafts for one firm, optionally one kind. */
export function useChallanDrafts(
  companyId: string | null,
  kind?: "challan" | "job_work_send",
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useQuery({
    queryKey: [
      "operations",
      account,
      companyId,
      "challan",
      "drafts",
      kind ?? "all",
    ],
    enabled: Boolean(account && companyId),
    queryFn: ({ signal }) => listChallanDrafts(companyId ?? "", kind, signal),
  });
}

/** Write a saved draft into the detail cache so reopening it never shows an older revision. */
export function storeChallanDraft(
  companyId: string,
  draft: ChallanDraftRecord,
) {
  const account = registerAccountKey(useAuth.getState().user);
  appQueryClient.setQueryData(
    ["operations", account, companyId, "challan", "draft", draft.id],
    { draft },
  );
  void appQueryClient
    .invalidateQueries({
      queryKey: ["operations", account, companyId, "challan", "drafts"],
    })
    .catch(() => undefined);
}

export function forgetChallanDraft(companyId: string, id: string) {
  const account = registerAccountKey(useAuth.getState().user);
  appQueryClient.removeQueries({
    queryKey: ["operations", account, companyId, "challan", "draft", id],
  });
}

export function useChallanDraft(companyId: string | null, id: string | null) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useQuery({
    queryKey: ["operations", account, companyId, "challan", "draft", id],
    enabled: Boolean(account && companyId && id),
    queryFn: ({ signal }) =>
      readChallanDraft(companyId ?? "", id ?? "", signal),
  });
}

/** Next Job Work Send number for a date; the server owns the series. */
export function useNextJobWorkSendNumber(
  companyId: string | null,
  date: string,
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useQuery({
    queryKey: [
      "operations",
      account,
      companyId,
      "job_work_send",
      "next-number",
      date,
    ],
    enabled: Boolean(account && companyId && date),
    queryFn: () => readNextJobWorkSendNumber(companyId ?? "", date),
  });
}

/** Close or reopen a send, then refresh every view that reads its stock. */
export function useCloseJobWorkSend(company: string) {
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: JobWorkSendClose }) =>
      closeJobWorkSend(company, id, input),
    onSuccess: () => {
      void invalidateOperations().catch(() => undefined);
    },
  });
}

/** Datasets a stock write makes stale; `operations` owns every kind and stock facet. */
const stockDatasets: ReadonlySet<string> = new Set([
  "operations",
  "overview",
  "orders",
]);

/**
 * Marks every cached view a stock write can change stale: the operation
 * registers (all kinds, stock choices, receive stock and next numbers), Home
 * overview lanes, order progress and Match & Analysis, plus the recycle bin.
 * Pass a company to keep the refresh to one firm.
 */
export async function invalidateOperations(company?: string) {
  const account = registerAccountKey(useAuth.getState().user);
  await Promise.all([
    appQueryClient.invalidateQueries({
      predicate: ({ queryKey: [dataset, owner, firm] }) =>
        typeof dataset === "string" &&
        stockDatasets.has(dataset) &&
        owner === account &&
        (!company || firm === company),
    }),
    invalidateAnalysisQueries(account, company ?? null),
    appQueryClient.invalidateQueries({
      queryKey: ["recycle-bin", account],
    }),
  ]);
}
