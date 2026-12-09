/**
 * Typed wrappers for the business routes (src/server/routes) — the one place
 * pages and components import from, so request shapes and response shapes
 * stay in step with @kataria-syntex/shared on both sides.
 */
import { api } from "@kataria-syntex/app-core/api";
import type {
  HistoryPayload,
  RawEntry,
  RecycleItem,
} from "@kataria-syntex/shared/business";
import {
  colourProgramListResponseSchema,
  colourProgramEntrySchema,
  colourProgramHistoryPayloadSchema,
  type ColourProgramCreateInput,
  type ColourProgramDeliveryCreateInput,
  type ColourProgramQuery,
  type ColourProgramUpdateInput,
} from "@kataria-syntex/shared/colour-program";
import type { DyeSuggestion } from "@kataria-syntex/shared/dye-catalog";
import {
  jobSendRecordSchema,
  jobSendsPageSchema,
  jobSourceSchema,
  type JobVersion,
  type JobSendCursor,
  type JobSendListCriteria,
} from "@kataria-syntex/shared/job-work";
import {
  orderPageSchema,
  orderEnvelopeSchema,
  orderDuplicateCheckResponseSchema,
  orderHistoryPayloadSchema,
  type OrderSortKey,
  type OrderCursor,
  type OrderPage,
  type OrderRecord,
  type OrderDuplicateMatch,
  type OrderUpdateInput,
  type OrderStatusAction,
  type OrderHistoryPayload,
} from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import {
  overviewResponseSchema,
  overviewLanePageSchema,
  type OverviewCursor,
  type OverviewLane,
  type OverviewLanePage,
  type OverviewResponse,
} from "@kataria-syntex/shared/overview";
import type { RawEntryInput } from "@kataria-syntex/shared/raw-material";
import {
  rawStockEvidencePageSchema,
  rawQualityStockReportSchema,
} from "@kataria-syntex/shared/raw-stock-operation";
import {
  recycleBinPageSchema,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type RecycleBinPage,
} from "@kataria-syntex/shared/recycle-bin";
import {
  rawRegisterPageSchema,
  rawReceiptDetailSchema,
  type RawRegisterCriteria,
  type RegisterCursor,
} from "@kataria-syntex/shared/register-page";
import { searchResponseSchema } from "@kataria-syntex/shared/search";
import type { ServerSearchCategory } from "@kataria-syntex/shared/search-core";
import {
  SHARED_DOCS_ORIGIN,
  SHARED_LINK_CODE_PATTERN,
} from "@kataria-syntex/shared/shared-documents";
import {
  workerArrivalEnvelopeSchema,
  workerArrivalPageSchema,
  type WorkerArrivalPage,
  type WorkerArrivalListCriteria,
} from "@kataria-syntex/shared/worker-arrival";
import {
  workerQualityLedgerResponseSchema,
  type WorkerQualityOpeningUpsertInput,
} from "@kataria-syntex/shared/worker-quality-ledger";
import {
  workerReconciliationResponseSchema,
  dyerComparisonSaveResultSchema,
  type DyerComparisonUpsertInput,
} from "@kataria-syntex/shared/worker-reconciliation";
import {
  workerResponsibilityPageSchema,
  workerResponsibilityHistorySchema,
  type WorkerResponsibilityEvent,
} from "@kataria-syntex/shared/worker-responsibility";
import {
  workerSendBalanceRecordSchema,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared/worker-send-balance";
import { array, literal, record, strictObject, string } from "zod";

// One schema per response envelope. Building the same Zod object inside each
// call allocated and re-validated the shape on every request.
const jobStockEnvelopeSchema = strictObject({
  stock: array(jobSourceSchema),
});
const jobSendEnvelopeSchema = strictObject({
  send: jobSendRecordSchema,
  // Rides along with the single-send read so a detail needs one request.
  balance: workerSendBalanceRecordSchema.nullable(),
});
const workerSendBalancesEnvelopeSchema = strictObject({
  balances: record(string(), workerSendBalanceRecordSchema),
});
const colourProgramEntryEnvelopeSchema = strictObject({
  entry: colourProgramEntrySchema,
});
const okEnvelopeSchema = strictObject({ ok: literal(true) });
const urlEnvelopeSchema = strictObject({ url: string() });

export async function fetchDyeSuggestions(query: string, signal: AbortSignal) {
  const search = new URLSearchParams({ q: query });
  const { suggestions } = await api<{ suggestions: DyeSuggestion[] }>(
    `/masters/dye-suggestions?${search}`,
    { signal },
  );
  return suggestions;
}

export async function fetchJobStock(companyId: string, signal?: AbortSignal) {
  return jobStockEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/stock?company=${encodeURIComponent(companyId)}`,
      { signal },
    ),
  ).stock;
}
export async function listJobSendsPage(
  criteria: JobSendListCriteria,
  cursor?: JobSendCursor,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ company: criteria.company });
  if (criteria.q) query.set("q", criteria.q);
  if (criteria.workerId) query.set("workerId", criteria.workerId);
  if (criteria.status !== "all") query.set("status", criteria.status);
  query.set("sort", criteria.sort);
  query.set("direction", criteria.direction);
  if (cursor) query.set("cursor", JSON.stringify(cursor));
  return jobSendsPageSchema.parse(
    await api<unknown>(`/job-work/sends?${query}`, { signal }),
  );
}
export async function fetchJobSend(
  companyId: string,
  id: string,
  signal?: AbortSignal,
) {
  return jobSendEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/sends/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ),
  ).send;
}

/** The send with its balance, from the one single-send request. */
export async function fetchJobSendDetail(
  companyId: string,
  id: string,
  signal?: AbortSignal,
) {
  return jobSendEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/sends/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ),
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
    const result = workerSendBalancesEnvelopeSchema.parse(
      await api<unknown>(`/job-work/balances?${query}`, { signal }),
    );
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
  criteria?: WorkerArrivalListCriteria,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ company: companyId });
  if (cursor) {
    query.set("beforeDate", cursor.date);
    query.set("beforeId", cursor.id);
    if (cursor.worker !== undefined) query.set("beforeWorker", cursor.worker);
    if (cursor.edge) query.set("edge", cursor.edge);
  }
  if (criteria?.q) query.set("q", criteria.q);
  if (criteria) {
    query.set("sort", criteria.sort);
    query.set("direction", criteria.direction);
  }
  return workerArrivalPageSchema.parse(
    await api<unknown>(`/job-work/arrivals?${query}`, { signal }),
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

export async function fetchColourProgram(
  query: ColourProgramQuery,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ company: query.company });
  if (query.q) params.set("q", query.q);
  if (query.status && query.status !== "all")
    params.set("status", query.status);
  if (query.workerId) params.set("workerId", query.workerId);
  if (query.deliveryPartyId)
    params.set("deliveryPartyId", query.deliveryPartyId);
  if (query.brokerId) params.set("brokerId", query.brokerId);
  return colourProgramListResponseSchema.parse(
    // The full-history list is the slowest read on a factory link, so it
    // gets longer than the uniform request timeout before failing.
    await api<unknown>(`/job-work/colour-program?${params}`, {
      signal,
      timeoutMs: 60_000,
    }),
  );
}

/** One entry by id, so save recovery never reloads the whole list. */
export async function fetchColourProgramEntry(
  companyId: string,
  id: string,
  signal?: AbortSignal,
) {
  return colourProgramEntryEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/colour-program/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ),
  ).entry;
}

export async function createColourProgramEntry(
  input: ColourProgramCreateInput,
) {
  return colourProgramEntryEnvelopeSchema.parse(
    await api<unknown>("/job-work/colour-program", {
      method: "POST",
      body: input,
    }),
  ).entry;
}

export async function updateColourProgramEntry(
  input: ColourProgramUpdateInput,
) {
  return colourProgramEntryEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/colour-program/${encodeURIComponent(input.id)}`,
      {
        method: "PUT",
        body: input,
      },
    ),
  ).entry;
}

export async function fetchColourProgramHistory(id: string) {
  return colourProgramHistoryPayloadSchema.parse(
    await api<unknown>(
      `/job-work/colour-program/${encodeURIComponent(id)}/history`,
    ),
  );
}

export async function recordColourProgramDelivery(
  input: ColourProgramDeliveryCreateInput,
) {
  return colourProgramEntryEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/colour-program/${encodeURIComponent(input.entryId)}/deliveries`,
      {
        method: "POST",
        body: input,
      },
    ),
  ).entry;
}

export async function deleteColourProgramEntry(
  companyId: string,
  entryId: string,
) {
  return okEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/colour-program/${encodeURIComponent(entryId)}?company=${encodeURIComponent(companyId)}`,
      { method: "DELETE" },
    ),
  );
}

export async function fetchWorkerQualityLedger(
  companyId: string,
  workerId: string,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ company: companyId, workerId });
  return workerQualityLedgerResponseSchema.parse(
    await api<unknown>(`/job-work/worker-ledger?${params}`, { signal }),
  );
}

export async function upsertWorkerQualityOpening(
  input: WorkerQualityOpeningUpsertInput,
) {
  return workerQualityLedgerResponseSchema.parse(
    await api<unknown>("/job-work/worker-ledger/opening", {
      method: "PUT",
      body: input,
    }),
  );
}

export async function fetchWorkerReconciliation(
  companyId: string,
  month: string,
  workerId?: string,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ company: companyId, month });
  if (workerId) params.set("workerId", workerId);
  return workerReconciliationResponseSchema.parse(
    // The monthly statement aggregates the company's history server-side,
    // so it gets longer than the uniform request timeout before failing.
    await api<unknown>(`/job-work/reconciliation?${params}`, {
      signal,
      timeoutMs: 60_000,
    }),
  );
}

export async function saveDyerStatementComparison(
  input: DyerComparisonUpsertInput,
) {
  return dyerComparisonSaveResultSchema.parse(
    await api<unknown>("/job-work/reconciliation/statement", {
      method: "PUT",
      body: input,
    }),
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
  const { url } = urlEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/sends/${encodeURIComponent(sendId)}/share-link`,
      { method: "POST" },
    ),
  );
  return verifyChallanLink(url);
}

/** Turns the link off: the old link and every printed QR code stop working. */
export async function revokeJobChallanLink(sendId: string): Promise<void> {
  okEnvelopeSchema.parse(
    await api<unknown>(
      `/job-work/sends/${encodeURIComponent(sendId)}/share-link`,
      { method: "DELETE" },
    ),
  );
}

/** One active share link for a saved challan; reused until turned off. */
export async function createOperationChallanLink(
  challanId: string,
): Promise<string> {
  const { url } = urlEnvelopeSchema.parse(
    await api<unknown>(
      `/challans/${encodeURIComponent(challanId)}/share-link`,
      { method: "POST" },
    ),
  );
  return verifyChallanLink(url);
}

/** Turns a challan's active share link off so previous links/QRs stop working. */
export async function revokeOperationChallanLink(
  challanId: string,
): Promise<void> {
  okEnvelopeSchema.parse(
    await api<unknown>(
      `/challans/${encodeURIComponent(challanId)}/share-link`,
      { method: "DELETE" },
    ),
  );
}

export {
  listMasterRecords,
  saveMasterRecord,
  fetchMasterHistory,
  restoreMasterVersion,
  listCompanies,
  createCompany,
  listParties,
  createParty,
  listQualities,
  createQuality,
} from "./masters-api";

// The raw entry input shape travels with this module so forms import one name.
export type { RawEntryInput } from "@kataria-syntex/shared/raw-material";

/** Everything a create or edit sends; the company rides on create only. */

export async function listRawRegister(
  criteria: RawRegisterCriteria,
  cursor?: RegisterCursor,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(criteria))
    if (value) query.set(key, value);
  if (cursor) query.set("cursor", JSON.stringify(cursor));
  return rawRegisterPageSchema.parse(
    await api<unknown>(`/raw-material/register?${query}`, { signal }),
  );
}

export async function fetchRawReceipt(
  companyId: string,
  id: string,
  signal?: AbortSignal,
) {
  return rawReceiptDetailSchema.parse(
    await api<unknown>(
      `/raw-material/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
      { signal },
    ),
  );
}

/**
 * The by-id routes enforce the company scope when it is sent, so callers
 * that know the active company pass it; the parameter stays optional for
 * callers that only hold the entry id.
 */
function companyScope(companyId?: string): string {
  return companyId ? `?company=${encodeURIComponent(companyId)}` : "";
}

export async function fetchRawStockEvidence(
  id: string,
  beforeRevision?: number,
  companyId?: string,
) {
  const params = new URLSearchParams();
  if (beforeRevision !== undefined)
    params.set("beforeRevision", String(beforeRevision));
  if (companyId) params.set("company", companyId);
  const query = params.toString();
  return rawStockEvidencePageSchema.parse(
    await api<unknown>(
      `/raw-material/${encodeURIComponent(id)}/stock${query ? `?${query}` : ""}`,
    ),
  );
}

export async function fetchQualityStock(
  companyId: string,
  signal?: AbortSignal,
) {
  return rawQualityStockReportSchema.parse(
    await api<unknown>(
      `/raw-material/quality-stock?company=${encodeURIComponent(companyId)}`,
      { signal },
    ),
  );
}

export function updateRawEntry(
  id: string,
  input: RawEntryInput,
  companyId?: string,
) {
  return api<{ entry: RawEntry }>(
    `/raw-material/${encodeURIComponent(id)}${companyScope(companyId)}`,
    {
      method: "PUT",
      body: input,
    },
  );
}

export function deleteRawEntry(id: string, companyId?: string) {
  return api<undefined>(
    `/raw-material/${encodeURIComponent(id)}${companyScope(companyId)}`,
    {
      method: "DELETE",
    },
  );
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

export function fetchHistory(id: string, companyId?: string) {
  return api<HistoryPayload>(
    `/raw-material/${encodeURIComponent(id)}/history${companyScope(companyId)}`,
  );
}

export function restoreVersion(
  id: string,
  version: number,
  companyId?: string,
) {
  return api<{ entry: RawEntry }>(
    `/raw-material/${encodeURIComponent(id)}/versions/${version}/restore${companyScope(companyId)}`,
    { method: "POST" },
  );
}

/** Demo only: a revoked sample session is reopened from the sign-in screen. */
export async function openDemoSession() {
  await api<{ ok: boolean }>("/auth/demo/session", { method: "POST" });
}

export function listRecycleBin(
  criteria: RecycleBinCriteria = {
    sort: "deletedAt",
    direction: "desc",
    deadline: "all",
  },
  cursor?: RecycleBinCursor,
  signal?: AbortSignal,
): Promise<RecycleBinPage> {
  const params = new URLSearchParams();
  if (criteria.q) params.set("q", criteria.q);
  if (criteria.deletedAfter) params.set("deletedAfter", criteria.deletedAfter);
  if (criteria.deletedBefore)
    params.set("deletedBefore", criteria.deletedBefore);
  if (criteria.deadline && criteria.deadline !== "all")
    params.set("deadline", criteria.deadline);
  if (criteria.sort && criteria.sort !== "deletedAt")
    params.set("sort", criteria.sort);
  if (criteria.direction && criteria.direction !== "desc")
    params.set("direction", criteria.direction);
  if (cursor) params.set("cursor", JSON.stringify(cursor));
  const query = params.toString();
  return api<unknown>(query ? `/recycle-bin?${query}` : "/recycle-bin", {
    signal,
  }).then((data) => recycleBinPageSchema.parse(data));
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
  sort?: OrderSortKey;
  direction?: "asc" | "desc";
  cursor?: OrderCursor;
  signal?: AbortSignal;
}): Promise<OrderPage> {
  const query = new URLSearchParams({ company: params.companyId });
  if (params.status) query.set("status", params.status);
  if (params.partyId) query.set("party", params.partyId);
  if (params.denier) query.set("denier", params.denier);
  if (params.q) query.set("q", params.q);
  if (params.sort) query.set("sort", params.sort);
  if (params.direction) query.set("direction", params.direction);
  if (params.cursor) {
    query.set("beforeDate", params.cursor.date);
    query.set("beforeId", params.cursor.id);
    if (params.cursor.value !== undefined)
      query.set("beforeValue", String(params.cursor.value ?? ""));
    if (params.cursor.edge) query.set("edge", params.cursor.edge);
  }
  return orderPageSchema.parse(
    await api<unknown>(`/orders?${query}`, { signal: params.signal }),
  );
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

export async function fetchOverview(
  companyId: string,
  q?: string,
  signal?: AbortSignal,
): Promise<OverviewResponse> {
  const params = new URLSearchParams({ company: companyId });
  if (q) params.set("q", q);
  return overviewResponseSchema.parse(
    await api<unknown>(`/overview?${params}`, { signal, timeoutMs: 60_000 }),
  );
}

export async function fetchOverviewLane(
  companyId: string,
  lane: OverviewLane,
  options?: { q?: string; cursor?: OverviewCursor; signal?: AbortSignal },
): Promise<OverviewLanePage> {
  const params = new URLSearchParams({ company: companyId, lane });
  if (options?.q) params.set("q", options.q);
  if (options?.cursor) params.set("cursor", JSON.stringify(options.cursor));
  return overviewLanePageSchema.parse(
    await api<unknown>(`/overview?${params}`, {
      signal: options?.signal,
      timeoutMs: 60_000,
    }),
  );
}
