import { queryOptions } from "@tanstack/react-query";
import type { MasterKind } from "@kataria-syntex/shared";
import { listMasterRecords } from "@/lib/masters-api";

export function masterListQuery(account: string | null, kind: MasterKind) {
  return queryOptions({
    queryKey: ["master-list", account, kind],
    queryFn: async ({ signal }) => ({
      kind,
      ...(await listMasterRecords(kind, signal)),
    }),
  });
}
