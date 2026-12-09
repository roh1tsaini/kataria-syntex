import { queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import type { Company, Party, Quality } from "@kataria-syntex/shared/business";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import type {
  MasterInput,
  MasterRecord,
  MasterVersion,
} from "@kataria-syntex/shared/masters";

export type MasterListOptions = {
  signal?: AbortSignal;
  /**
   * Color pickers that never read recipes: asks the server to leave the
   * recipe JSON out of the transfer (`?summary=1`).
   */
  summary?: boolean;
};

/**
 * A bare signal keeps the long-standing call shape; pickers pass
 * `{ summary: true, signal }` instead.
 */
export function listMasterRecords(
  kind: MasterKind,
  options?: AbortSignal | MasterListOptions,
) {
  const signal = options instanceof AbortSignal ? options : options?.signal;
  const summary =
    !(options instanceof AbortSignal) && options?.summary === true;
  const query = summary ? "?summary=1" : "";
  return api<{ records: MasterRecord[] }>(`/masters/${kind}${query}`, {
    signal,
  });
}

export function saveMasterRecord(input: MasterInput, id?: string) {
  return api<{ record: MasterRecord }>(
    `/masters/${input.kind}${id ? `/${encodeURIComponent(id)}` : ""}`,
    { method: id ? "PUT" : "POST", body: input },
  );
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

export function createCompany(name: string) {
  return api<{ company: Company }>("/companies", {
    method: "POST",
    body: { name },
  });
}

export function listParties() {
  return api<{ parties: Party[] }>("/parties");
}

/** `tag` rides along when the add comes from the supplier picker. */
export function createParty(name: string, tag?: string) {
  return api<{ party: Party }>("/parties", {
    method: "POST",
    body: tag ? { name, tag } : { name },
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
export function masterListQuery(
  account: string | null,
  kind: MasterKind,
  options?: { summary?: boolean },
) {
  const summary = options?.summary === true;
  return queryOptions({
    // The suffix keeps the summary shape (no recipe JSON) and the full
    // shape in separate cache entries: one download can serve every
    // picker that reads the same shape, and neither can leak into the
    // other.
    queryKey: ["master-list", account, kind, summary ? "summary" : "full"],
    queryFn: async ({ signal }) => ({
      kind,
      ...(await listMasterRecords(kind, { summary, signal })),
    }),
  });
}
