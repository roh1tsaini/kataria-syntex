import { queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import type { Company, Party, Quality } from "@kataria-syntex/shared/business";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type { MasterInput, MasterRecord } from "@kataria-syntex/shared/masters";

function listMasterRecords(kind: MasterKind, signal?: AbortSignal) {
  return api<{ records: MasterRecord[] }>(`/masters/${kind}`, { signal });
}

/** One record as it is saved now. */
export function readMasterRecord(kind: MasterKind, id: string) {
  return api<{ record: MasterRecord }>(
    `/masters/${kind}/${encodeURIComponent(id)}`,
  );
}

export function saveMasterRecord(input: MasterInput, id?: string) {
  return api<{ record: MasterRecord }>(
    `/masters/${input.kind}${id ? `/${encodeURIComponent(id)}` : ""}`,
    { method: id ? "PUT" : "POST", body: input },
  );
}

export function deleteMasterRecord(kind: MasterKind, id: string) {
  return api<void>(`/masters/${kind}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function listCompanies() {
  return api<{ companies: Company[] }>("/companies");
}

export function listParties() {
  return api<{ parties: Party[] }>("/parties");
}

export function listQualities() {
  return api<{ qualities: Quality[] }>("/qualities");
}

/**
 * The master list query lives here so the boot graph (App shell into the
 * masters store) stays off the register query chunk.
 */
export function masterListQuery(account: string | null, kind: MasterKind) {
  return queryOptions({
    queryKey: ["master-list", account, kind],
    queryFn: async ({ signal }) => ({
      kind,
      ...(await listMasterRecords(kind, signal)),
    }),
  });
}
