/**
 * Typed wrappers for the business routes (src/server/routes), the one place
 * pages and components import from, so request shapes and response shapes
 * stay in step with @kataria-syntex/shared on both sides.
 */
import { api } from "@kataria-syntex/app-core/api";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import type { DyeSuggestion } from "@kataria-syntex/shared/dye-catalog";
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
import {
  recycleBinPageSchema,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type RecycleBinPage,
} from "@kataria-syntex/shared/recycle-bin";
import { searchResponseSchema } from "@kataria-syntex/shared/search";
import type { ServerSearchCategory } from "@kataria-syntex/shared/search-core";
import {
  SHARED_DOCS_ORIGIN,
  SHARED_LINK_CODE_PATTERN,
} from "@kataria-syntex/shared/shared-documents";
import { literal, strictObject, string } from "zod";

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
  entity: RecycleItem["entity"] = "order",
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
