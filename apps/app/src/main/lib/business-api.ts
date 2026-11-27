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
  rawQualityStockReportSchema,
  rawRegisterPageSchema,
  rawReceiptDetailSchema,
  workerArrivalEnvelopeSchema,
  workerArrivalPageSchema,
  type WorkerArrivalPage,
  type WorkerArrivalListCriteria,
  workerSendBalanceRecordSchema,
  workerResponsibilityPageSchema,
  workerResponsibilityHistorySchema,
  jobSendRecordSchema,
  jobSendsPageSchema,
  jobSourceSchema,
  colourProgramListResponseSchema,
  colourProgramEntrySchema,
  colourProgramHistoryPayloadSchema,
  workerQualityLedgerResponseSchema,
  workerReconciliationResponseSchema,
  dyerComparisonSaveResultSchema,
  type ColourProgramCreateInput,
  type ColourProgramDeliveryCreateInput,
  type ColourProgramQuery,
  type ColourProgramUpdateInput,
  type DyerComparisonUpsertInput,
  type WorkerQualityOpeningUpsertInput,
  recycleBinPageSchema,
  overviewResponseSchema,
  overviewLanePageSchema,
  type OverviewCursor,
  type OverviewLane,
  type OverviewLanePage,
  type OverviewResponse,
  type WorkerResponsibilityEvent,
  type WorkerSendBalanceRecord,
} from "@kataria-syntex/shared";
import { z } from "zod";
import type {
  RawRegisterCriteria,
  RegisterCursor,
  OrderStatus,
  OrderSortKey,
  OrderCursor,
  OrderPage,
  OrderRecord,
  OrderDuplicateMatch,
  OrderUpdateInput,
  OrderStatusAction,
  OrderHistoryPayload,
  HistoryPayload,
  DyeSuggestion,
  RawEntry,
  RecycleItem,
  RecycleBinCriteria,
  RecycleBinCursor,
  RecycleBinPage,
  JobVersion,
  RawEntryInput,
  JobSendCursor,
  JobSendListCriteria,
} from "@kataria-syntex/shared";

export async function fetchDyeSuggestions(query: string, signal: AbortSignal) {
  const search = new URLSearchParams({ q: query });
  const { suggestions } = await api<{ suggestions: DyeSuggestion[] }>(
    `/masters/dye-suggestions?${search}`,
    { signal },
  );
  return suggestions;
}

export async function fetchJobStock(companyId: string, signal?: AbortSignal) {
  return z
    .strictObject({ stock: z.array(jobSourceSchema) })
    .parse(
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
  return z
    .strictObject({ send: jobSendRecordSchema })
    .parse(
      await api<unknown>(
        `/job-work/sends/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
        { signal },
      ),
    ).send;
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
    await api<unknown>(`/job-work/colour-program?${params}`, { signal }),
  );
}

export async function createColourProgramEntry(
  input: ColourProgramCreateInput,
) {
  return z.strictObject({ entry: colourProgramEntrySchema }).parse(
    await api<unknown>("/job-work/colour-program", {
      method: "POST",
      body: input,
    }),
  ).entry;
}

export async function updateColourProgramEntry(
  input: ColourProgramUpdateInput,
) {
  return z.strictObject({ entry: colourProgramEntrySchema }).parse(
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
  return z.strictObject({ entry: colourProgramEntrySchema }).parse(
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
  return z
    .strictObject({ ok: z.literal(true) })
    .parse(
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
    await api<unknown>(`/job-work/reconciliation?${params}`, { signal }),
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

/** One active share link for a saved challan; reused until turned off. */
export async function createOperationChallanLink(
  challanId: string,
): Promise<string> {
  const { url } = z
    .strictObject({ url: z.string() })
    .parse(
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
  z.strictObject({ ok: z.literal(true) }).parse(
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

/** Everything a create or edit sends; the company rides on create only. */
export type { RawEntryInput } from "@kataria-syntex/shared";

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
    await api<unknown>(`/overview?${params}`, { signal }),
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
    await api<unknown>(`/overview?${params}`, { signal: options?.signal }),
  );
}
