/**
 * Typed wrappers for the business routes (src/server/routes) — the one place
 * pages and components import from, so request shapes and response shapes
 * stay in step with @kataria-syntex/shared on both sides.
 */
import { api } from "@kataria-syntex/app-core";
import type {
  Company,
  HistoryPayload,
  MasterInput,
  MasterKind,
  MasterRecord,
  MasterVersion,
  Party,
  Quality,
  RawEntry,
  RecycleItem,
  JobWorkData,
  JobSend,
  JobSendInput,
  JobReceiptInput,
  JobVersion,
  RawEntryInput,
} from "@kataria-syntex/shared";

export function listJobWork(companyId: string) {
  return api<JobWorkData>(`/job-work?company=${encodeURIComponent(companyId)}`);
}
export function createJobSend(input: JobSendInput) {
  return api<{ send: JobSend }>("/job-work/send", {
    method: "POST",
    body: input,
  });
}
export function createJobReceipt(input: JobReceiptInput) {
  return api<{ send: JobSend }>("/job-work/receive", {
    method: "POST",
    body: input,
  });
}
export function fetchJobHistory(companyId: string, id: string) {
  return api<{ versions: JobVersion[] }>(
    `/job-work/${encodeURIComponent(id)}/history?company=${encodeURIComponent(companyId)}`,
  );
}

export function listMasterRecords(kind: MasterKind) {
  return api<{ records: MasterRecord[] }>(`/masters/${kind}`);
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

/** Everything a create or edit sends; the company rides on create only. */
export type { RawEntryInput } from "@kataria-syntex/shared";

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

export function listRawEntries(companyId: string) {
  return api<{ entries: RawEntry[] }>(
    `/raw-material?company=${encodeURIComponent(companyId)}`,
  );
}

export function createRawEntry(companyId: string, input: RawEntryInput) {
  return api<{ entry: RawEntry }>("/raw-material", {
    method: "POST",
    body: { companyId, ...input },
  });
}

export function updateRawEntry(id: string, input: RawEntryInput) {
  return api<{ entry: RawEntry }>(`/raw-material/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: input,
  });
}

export function deleteRawEntry(id: string) {
  return api<undefined>(`/raw-material/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/** Live duplicate-challan warning while the form is open. */
export function checkChallan(query: {
  company: string;
  supplier: string;
  challan: string;
  exclude?: string;
}) {
  const params = new URLSearchParams({
    company: query.company,
    supplier: query.supplier,
    challan: query.challan,
  });
  if (query.exclude) params.set("exclude", query.exclude);
  return api<{ found: boolean; date: string | null }>(
    `/raw-material/challan-check?${params.toString()}`,
  );
}

export function fetchHistory(id: string) {
  return api<HistoryPayload>(`/raw-material/${encodeURIComponent(id)}/history`);
}

export function restoreVersion(id: string, version: number) {
  return api<{ entry: RawEntry }>(
    `/raw-material/${encodeURIComponent(id)}/versions/${version}/restore`,
    { method: "POST" },
  );
}

export function listRecycleBin() {
  return api<{ items: RecycleItem[] }>("/recycle-bin");
}

export function restoreRecycleItem(id: string) {
  return api<{ status: string }>(
    `/recycle-bin/raw_entry/${encodeURIComponent(id)}/restore`,
    { method: "POST" },
  );
}
