import { queryOptions } from "@tanstack/react-query";
import type { MasterKind } from "@kataria-syntex/shared";
import { listMasterRecords, listRawEntries } from "@/lib/business-api";

export function masterListQuery(account: string | null, kind: MasterKind) {
  return queryOptions({
    queryKey: ["master-list", account, kind],
    queryFn: async ({ signal }) => ({
      kind,
      ...(await listMasterRecords(kind, signal)),
    }),
  });
}

export function rawRegisterQuery(
  account: string | null,
  companyId: string | null,
) {
  return queryOptions({
    queryKey: ["raw-material", account, companyId],
    queryFn: ({ signal }) => listRawEntries(companyId ?? "", signal),
  });
}
