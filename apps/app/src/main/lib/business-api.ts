/**
 * Typed wrappers for the business routes (src/server/routes) — the one place
 * pages and components import from, so request shapes and response shapes
 * stay in step with @kataria-syntex/shared on both sides.
 */
import { api } from "@kataria-syntex/app-core";
import {
  rawStockEvidencePageSchema,
  rawStockRegisterSchema,
  workerArrivalEnvelopeSchema,
  workerArrivalPageSchema,
  type WorkerArrivalPage,
  workerSendBalanceRecordSchema,
  workerResponsibilityPageSchema,
  workerResponsibilityHistorySchema,
  jobWorkDataSchema,
  type WorkerResponsibilityEvent,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { z } from "zod";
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
  JobVersion,
  RawEntryInput,
} from "@kataria-syntex/shared";

export async function listJobWork(companyId: string) {
  return jobWorkDataSchema.parse(
    await api<unknown>(`/job-work?company=${encodeURIComponent(companyId)}`),
  );
}
export async function listWorkerResponsibility(
  companyId: string,
  sendId: string,
  afterId?: string,
) {
  const query = new URLSearchParams({ company: companyId, sendId });
  if (afterId) query.set("afterId", afterId);
  return workerResponsibilityPageSchema.parse(
    await api<unknown>(`/job-work/responsibility?${query}`),
  );
}
export async function listWorkerResponsibilityHistory(
  companyId: string,
  sendId: string,
  before?: Pick<WorkerResponsibilityEvent, "id" | "at">,
) {
  const query = new URLSearchParams({ company: companyId, sendId });
  if (before) {
    query.set("beforeAt", before.at);
    query.set("beforeId", before.id);
  }
  return workerResponsibilityHistorySchema.parse(
    await api<unknown>(`/job-work/responsibility/history?${query}`),
  );
}
export async function listWorkerSendBalances(companyId: string, ids: string[]) {
  const balances: Record<string, WorkerSendBalanceRecord> = {};
  const unique = [...new Set(ids)];
  for (let offset = 0; offset < unique.length; offset += 200) {
    const query = new URLSearchParams({ company: companyId });
    const part = unique.slice(offset, offset + 200);
    for (const id of part) query.append("sendId", id);
    const result = z
      .strictObject({
        balances: z.record(z.string(), workerSendBalanceRecordSchema),
      })
      .parse(await api<unknown>(`/job-work/balances?${query}`));
    if (
      Object.entries(result.balances).some(
        ([id, balance]) => !part.includes(id) || balance.sendId !== id,
      )
    )
      throw new Error(
        "The worker balances could not be verified. Refresh and try again.",
      );
    Object.assign(balances, result.balances);
  }
  return balances;
}
export async function listWorkerArrivals(
  companyId: string,
  cursor?: NonNullable<WorkerArrivalPage["nextCursor"]>,
) {
  const query = new URLSearchParams({ company: companyId });
  if (cursor) {
    query.set("beforeDate", cursor.date);
    query.set("beforeId", cursor.id);
  }
  return workerArrivalPageSchema.parse(
    await api<unknown>(`/job-work/arrivals?${query}`),
  );
}
export async function fetchWorkerArrival(companyId: string, id: string) {
  return workerArrivalEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/arrivals/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
    ),
  );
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

export async function listRawEntries(companyId: string) {
  return rawStockRegisterSchema.parse(
    await api<unknown>(
      `/raw-material?company=${encodeURIComponent(companyId)}`,
    ),
  );
}

export async function fetchRawStockEvidence(
  id: string,
  beforeRevision?: number,
) {
  const query =
    beforeRevision === undefined ? "" : `?beforeRevision=${beforeRevision}`;
  return rawStockEvidencePageSchema.parse(
    await api<unknown>(`/raw-material/${encodeURIComponent(id)}/stock${query}`),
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
