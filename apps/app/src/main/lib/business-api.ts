/**
 * Typed wrappers for the business routes (src/server/routes), the one place
 * pages and components import from, so request shapes and response shapes
 * stay in step with @kataria-syntex/shared on both sides.
 */
import { api } from "@kataria-syntex/app-core/api";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import {
  orderPageSchema,
  orderOptionsPageSchema,
  orderEnvelopeSchema,
  orderDuplicateCheckResponseSchema,
  orderHistoryPayloadSchema,
  type OrderSortKey,
  type OrderCursor,
  type OrderPage,
  type OrderOptionsPage,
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
  OPERATIONAL_RECYCLE_BIN_ENTITIES,
  recycleBinPageSchema,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type RecycleBinPage,
} from "@kataria-syntex/shared/recycle-bin";
import { searchResponseSchema } from "@kataria-syntex/shared/search";
import type { ServerSearchCategory } from "@kataria-syntex/shared/search-core";

export {
  listMasterRecords,
  saveMasterRecord,
  deleteMasterRecord,
  fetchMasterHistory,
  restoreMasterVersion,
  listCompanies,
  listParties,
  createParty,
  listQualities,
  createQuality,
} from "./masters-api";

/** Dev mode only: a revoked local session is reopened from the sign-in screen. */
export async function openDevSession() {
  await api<{ ok: boolean }>("/auth/dev/session", { method: "POST" });
}

export function listRecycleBin(
  criteria: RecycleBinCriteria,
  cursor?: RecycleBinCursor,
  signal?: AbortSignal,
): Promise<RecycleBinPage> {
  const params = new URLSearchParams({ company: criteria.company });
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
  return api<unknown>(`/recycle-bin?${params.toString()}`, {
    signal,
  }).then((data) => recycleBinPageSchema.parse(data));
}

const operationalRecycleEntities: ReadonlySet<string> = new Set(
  OPERATIONAL_RECYCLE_BIN_ENTITIES,
);

export function restoreRecycleItem(
  id: string,
  entity: RecycleItem["entity"] = "order",
  companyId?: string | null,
) {
  const query =
    companyId && operationalRecycleEntities.has(entity)
      ? `?company=${encodeURIComponent(companyId)}`
      : "";
  return api<{ status: string }>(
    `/recycle-bin/${encodeURIComponent(entity)}/${encodeURIComponent(id)}/restore${query}`,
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
export async function listOrderOptions(params: {
  companyId: string;
  status?: OrderStatus;
  partyId?: string;
  denier?: string;
  q?: string;
  sort?: OrderSortKey;
  direction?: "asc" | "desc";
  cursor?: OrderCursor;
  signal?: AbortSignal;
}): Promise<OrderOptionsPage> {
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
  return orderOptionsPageSchema.parse(
    await api<unknown>(`/orders/options?${query}`, { signal: params.signal }),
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
  companyId: string,
  id: string,
  input: OrderUpdateInput,
): Promise<OrderRecord> {
  return orderEnvelopeSchema.parse(
    await api<unknown>(
      `/orders/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId)}`,
      {
        method: "PUT",
        body: input,
      },
    ),
  ).order;
}
export async function changeOrderStatus(
  companyId: string,
  id: string,
  action: OrderStatusAction,
): Promise<OrderRecord> {
  return orderEnvelopeSchema.parse(
    await api<unknown>(
      `/orders/${encodeURIComponent(id)}/status?company=${encodeURIComponent(companyId)}`,
      {
        method: "POST",
        body: action,
      },
    ),
  ).order;
}
export async function deleteOrder(
  companyId: string,
  id: string,
  revision: number,
): Promise<void> {
  const query = new URLSearchParams({
    company: companyId,
    revision: String(revision),
  });
  await api<unknown>(`/orders/${encodeURIComponent(id)}?${query}`, {
    method: "DELETE",
  });
}
export async function fetchOrderHistory(
  companyId: string,
  id: string,
): Promise<OrderHistoryPayload> {
  return orderHistoryPayloadSchema.parse(
    await api<unknown>(
      `/orders/${encodeURIComponent(id)}/history?company=${encodeURIComponent(companyId)}`,
    ),
  );
}
export async function restoreOrderVersion(
  companyId: string,
  id: string,
  version: number,
): Promise<OrderRecord> {
  return orderEnvelopeSchema.parse(
    await api<unknown>(
      `/orders/${encodeURIComponent(id)}/versions/${version}/restore?company=${encodeURIComponent(companyId)}`,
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
