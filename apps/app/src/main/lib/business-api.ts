/**
 * Typed wrappers for the business routes (src/server/routes) — the one place
 * pages and components import from, so request shapes and response shapes
 * stay in step with @kataria-syntex/shared on both sides.
 */
import { api } from "@kataria-syntex/app-core";
import {
  SHARED_DOCS_ORIGIN,
  SHARED_LINK_CODE_PATTERN,
  searchResponseSchema,
  type ServerSearchCategory,
  orderPageSchema,
  orderEnvelopeSchema,
  orderDuplicateCheckResponseSchema,
  orderHistoryPayloadSchema,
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
  OrderStatus,
  OrderCursor,
  OrderPage,
  OrderRecord,
  OrderDuplicateMatch,
  OrderUpdateInput,
  OrderStatusAction,
  OrderHistoryPayload,
  Company,
  HistoryPayload,
  MasterInput,
  MasterKind,
  MasterRecord,
  MasterVersion,
  DyeSuggestion,
  Party,
  Quality,
  RawEntry,
  RecycleItem,
  JobVersion,
  RawEntryInput,
} from "@kataria-syntex/shared";

export async function fetchDyeSuggestions(query: string, signal: AbortSignal) {
  const search = new URLSearchParams({ q: query });
  const { suggestions } = await api<{ suggestions: DyeSuggestion[] }>(
    `/masters/dye-suggestions?${search}`,
    { signal },
  );
  return suggestions;
}

export async function listJobWork(companyId: string, signal?: AbortSignal) {
  return jobWorkDataSchema.parse(
    await api<unknown>(`/job-work?company=${encodeURIComponent(companyId)}`, {
      signal,
    }),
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
export async function listWorkerSendBalances(
  companyId: string,
  ids: string[],
  signal?: AbortSignal,
) {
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
      .parse(await api<unknown>(`/job-work/balances?${query}`, { signal }));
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
export async function fetchWorkerArrival(
  companyId: string,
  id: string,
  signal?: AbortSignal,
) {
  return workerArrivalEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/arrivals/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ),
  );
}
export function fetchJobHistory(companyId: string, id: string) {
  return api<{ versions: JobVersion[] }>(
    `/job-work/${encodeURIComponent(id)}/history?company=${encodeURIComponent(companyId)}`,
  );
}

/**
 * Checks the answer a link call must carry: our document site, with the link
 * code after `#`. Anything else is refused, so a wrong answer reaches neither
 * the clipboard nor the printed challan.
 */
export function verifyChallanLink(url: string): string {
  const code = url.startsWith(SHARED_DOCS_ORIGIN + "/#")
    ? url.slice(SHARED_DOCS_ORIGIN.length + 2)
    : "";
  if (!SHARED_LINK_CODE_PATTERN.test(code))
    throw new Error("The challan link answer could not be checked.");
  return url;
}

/** The one active challan link: made on first use, then reused as it is. */
export async function createJobChallanLink(sendId: string): Promise<string> {
  const { url } = z
    .strictObject({ url: z.string() })
    .parse(
      await api<unknown>(
        `/job-work/sends/${encodeURIComponent(sendId)}/share-link`,
        { method: "POST" },
      ),
    );
  return verifyChallanLink(url);
}

/** Turns the link off: the old link and every printed QR code stop working. */
export async function revokeJobChallanLink(sendId: string): Promise<void> {
  z.strictObject({ ok: z.literal(true) }).parse(
    await api<unknown>(
      `/job-work/sends/${encodeURIComponent(sendId)}/share-link`,
      { method: "DELETE" },
    ),
  );
}

export function listMasterRecords(kind: MasterKind, signal?: AbortSignal) {
  return api<{ records: MasterRecord[] }>(`/masters/${kind}`, { signal });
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

export async function listRawEntries(companyId: string, signal?: AbortSignal) {
  return rawStockRegisterSchema.parse(
    await api<unknown>(
      `/raw-material?company=${encodeURIComponent(companyId)}`,
      { signal },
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

export function restoreRecycleItem(
  id: string,
  entity: RecycleItem["entity"] = "raw_entry",
) {
  return api<{ status: string }>(
    `/recycle-bin/${encodeURIComponent(entity)}/${encodeURIComponent(id)}/restore`,
    { method: "POST" },
  );
}

export async function listOrders(params: {
  companyId: string;
  status?: OrderStatus;
  partyId?: string;
  denier?: string;
  q?: string;
  cursor?: OrderCursor;
}): Promise<OrderPage> {
  const query = new URLSearchParams({ company: params.companyId });
  if (params.status) query.set("status", params.status);
  if (params.partyId) query.set("party", params.partyId);
  if (params.denier) query.set("denier", params.denier);
  if (params.q) query.set("q", params.q);
  if (params.cursor) {
    query.set("beforeDate", params.cursor.date);
    query.set("beforeId", params.cursor.id);
  }
  return orderPageSchema.parse(await api<unknown>(`/orders?${query}`));
}
export async function fetchOrder(
  companyId: string,
  id: string,
  signal?: AbortSignal,
): Promise<OrderRecord> {
  return orderEnvelopeSchema.parse(
    await api<unknown>(
      `/orders/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ),
  ).order;
}
export async function checkDuplicateOrders(
  query: {
    companyId: string;
    partyId: string;
    date: string;
    exclude?: string;
  },
  signal?: AbortSignal,
): Promise<OrderDuplicateMatch[]> {
  const params = new URLSearchParams({
    company: query.companyId,
    partyId: query.partyId,
    date: query.date,
  });
  if (query.exclude) params.set("exclude", query.exclude);
  return orderDuplicateCheckResponseSchema.parse(
    await api<unknown>(`/orders/duplicate-check?${params}`, { signal }),
  ).matches;
}
export async function updateOrder(
  id: string,
  input: OrderUpdateInput,
): Promise<OrderRecord> {
  return orderEnvelopeSchema.parse(
    await api<unknown>(`/orders/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: input,
    }),
  ).order;
}
export async function changeOrderStatus(
  id: string,
  action: OrderStatusAction,
): Promise<OrderRecord> {
  return orderEnvelopeSchema.parse(
    await api<unknown>(`/orders/${encodeURIComponent(id)}/status`, {
      method: "POST",
      body: action,
    }),
  ).order;
}
export async function deleteOrder(id: string, revision: number): Promise<void> {
  await api<unknown>(`/orders/${encodeURIComponent(id)}?revision=${revision}`, {
    method: "DELETE",
  });
}
export async function fetchOrderHistory(
  id: string,
): Promise<OrderHistoryPayload> {
  return orderHistoryPayloadSchema.parse(
    await api<unknown>(`/orders/${encodeURIComponent(id)}/history`),
  );
}
export async function restoreOrderVersion(
  id: string,
  version: number,
): Promise<OrderRecord> {
  return orderEnvelopeSchema.parse(
    await api<unknown>(
      `/orders/${encodeURIComponent(id)}/versions/${version}/restore`,
      { method: "POST" },
    ),
  ).order;
}

export async function searchWorkspace({
  companyId,
  q,
  category,
  signal,
}: {
  companyId?: string;
  q: string;
  category?: ServerSearchCategory;
  signal?: AbortSignal;
}) {
  const query = new URLSearchParams({ q });
  if (companyId) query.set("company", companyId);
  if (category) query.set("category", category);
  return searchResponseSchema.parse(
    await api<unknown>(`/search?${query}`, { signal }),
  );
}
