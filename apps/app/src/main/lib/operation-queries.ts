import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  listOperationRegister,
  listOperationStock,
  readOperationRecord,
  type OperationCursor,
} from "@kataria-syntex/app-core/operation-registers";
import { useAuth } from "@kataria-syntex/app-core/store/auth";
import type {
  ChallanRegisterCriteria,
  OperationKind,
  PackingRegisterCriteria,
} from "@kataria-syntex/shared/packing-challan-core";
import { appQueryClient, registerAccountKey } from "./query";

export function operationRegisterQueryOptions<K extends OperationKind>(
  account: string | null,
  kind: K,
  criteria: K extends "packing"
    ? PackingRegisterCriteria
    : ChallanRegisterCriteria,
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
  criteria: K extends "packing"
    ? Omit<PackingRegisterCriteria, "company">
    : Omit<ChallanRegisterCriteria, "company">,
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  const full = { ...criteria, company: company ?? "" } as K extends "packing"
    ? PackingRegisterCriteria
    : ChallanRegisterCriteria;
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

export function useOperationStock(
  kind: OperationKind,
  company: string,
  enabled = true,
) {
  const account = useAuth((state) => registerAccountKey(state.user));
  return useQuery({
    queryKey: ["operations", account, company, kind, "stock"],
    enabled: Boolean(account && company && enabled),
    queryFn: ({ signal }) => listOperationStock(kind, company, signal),
  });
}

export async function invalidateOperations(company?: string) {
  const account = registerAccountKey(useAuth.getState().user);
  const stockDatasets = ["operations", "raw-material", "overview", "job-sends"];
  await Promise.all([
    appQueryClient.invalidateQueries({
      predicate: ({ queryKey: [dataset, owner, firm] }) =>
        typeof dataset === "string" &&
        stockDatasets.includes(dataset) &&
        owner === account &&
        (!company || firm === company),
    }),
    appQueryClient.invalidateQueries({
      queryKey: ["recycle-bin", account],
    }),
  ]);
}
