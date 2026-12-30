import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  listChallanDrafts,
  listChallans,
  readChallanDraft,
  readOperationRecord,
  type OperationCursor,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type { ChallanDraftRecord } from "@kataria-syntex/shared/challan";
import type {
  ChallanRegisterCriteria,
  OperationKind,
} from "@kataria-syntex/shared/challan-core";
import { appQueryClient, keepRowsWhen, registerAccountKey } from "./query";

export function challanRegisterQueryOptions(
  account: string | null,
  criteria: ChallanRegisterCriteria,
) {
  return infiniteQueryOptions({
    queryKey: [
      "operations",
      account,
      criteria.company,
      "challan",
      "list",
      criteria,
    ],
    initialPageParam: undefined as OperationCursor | undefined,
    maxPages: 5,
    queryFn: ({ signal, pageParam }) =>
      listChallans(criteria, pageParam, signal),
    getNextPageParam: (page) => page.next ?? undefined,
  });
}

export function useChallanRegister(
  company: string | null,
  criteria: Omit<ChallanRegisterCriteria, "company">,
  enabled = true,
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useInfiniteQuery({
    ...challanRegisterQueryOptions(account, {
      ...criteria,
      company: company ?? "",
    }),
    enabled: Boolean(account && company && enabled),
    placeholderData: keepRowsWhen((queryKey) => {
      const queryCriteria = queryKey[5];
      return (
        queryKey[0] === "operations" &&
        queryKey[1] === account &&
        queryKey[2] === (company ?? "") &&
        queryKey[3] === "challan" &&
        queryKey[4] === "list" &&
        typeof queryCriteria === "object" &&
        queryCriteria !== null &&
        (queryCriteria as ChallanRegisterCriteria).typeId === criteria.typeId &&
        (queryCriteria as ChallanRegisterCriteria).challanType ===
          criteria.challanType
      );
    }),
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

/** Server-stored challan drafts for one firm, optionally one kind. */
export function challanDraftsQuery(
  account: string | null,
  companyId: string | null,
  kind?: "challan" | "job_work",
) {
  return queryOptions({
    queryKey: [
      "operations",
      account,
      companyId,
      "challan",
      "drafts",
      kind ?? "all",
    ],
    queryFn: ({ signal }) => listChallanDrafts(companyId ?? "", kind, signal),
  });
}

export function useChallanDrafts(
  companyId: string | null,
  kind?: "challan" | "job_work",
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useQuery({
    ...challanDraftsQuery(account, companyId, kind),
    enabled: Boolean(account && companyId),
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

/** Datasets an operation write makes stale. */
const operationDatasets: ReadonlySet<string> = new Set([
  "operations",
  "job-work-flow",
  "orders",
  "tracker",
]);

/**
 * Marks every cached view an operation write can change stale: the operation
 * registers, Home overview lanes, order progress and Tracker, plus
 * the recycle bin. Pass a company to keep the refresh to one firm.
 */
export async function invalidateOperations(company?: string) {
  const account = registerAccountKey(useAuth.getState().user);
  await Promise.all([
    appQueryClient.invalidateQueries({
      predicate: ({ queryKey: [dataset, owner, firm] }) =>
        typeof dataset === "string" &&
        operationDatasets.has(dataset) &&
        owner === account &&
        (!company || firm === company),
    }),
    appQueryClient.invalidateQueries({
      queryKey: ["recycle-bin", account],
    }),
  ]);
}
