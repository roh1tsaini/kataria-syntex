import { queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import type { Company, Party, Quality } from "@kataria-syntex/shared/business";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type {
  MasterInput,
  MasterRecord,
  MasterVersion,
  PartyMasterRecord,
} from "@kataria-syntex/shared/masters";

export function listMasterRecords(kind: MasterKind, signal?: AbortSignal) {
  return api<{ records: MasterRecord[] }>(`/masters/${kind}`, { signal });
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

export function fetchMasterHistory(record: MasterRecord) {
  return api<{ versions: MasterVersion[] }>(
    `/masters/${record.kind}/${encodeURIComponent(record.id)}/history`,
  );
}

export function restoreMasterVersion(record: MasterRecord, version: number) {
  return api<{ record: MasterRecord }>(
    `/masters/${record.kind}/${encodeURIComponent(record.id)}/versions/${version}/restore`,
    { method: "POST" },
  );
}

export function listCompanies() {
  return api<{ companies: Company[] }>("/companies");
}

export function listParties() {
  return api<{ parties: Party[] }>("/parties");
}

/**
 * Quick-add Party shortcut: a name plus an optional first delivery address.
 * Returns the full record, locations included, so the caller can patch the
 * master-list cache without a refetch.
 */
export function createParty(name: string, deliveryAddress?: string) {
  return api<{ party: PartyMasterRecord }>("/parties", {
    method: "POST",
    body: { name, deliveryAddress: deliveryAddress ?? "" },
  });
}

export function listQualities() {
  return api<{ qualities: Quality[] }>("/qualities");
}

export function createQuality(name: string) {
  return api<{ quality: Quality }>("/qualities", {
    method: "POST",
    body: { name },
  });
}

/**
 * The master list query lives here, not in register-queries, so the boot
 * graph (App shell into the masters store) never pulls the register chunk.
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
