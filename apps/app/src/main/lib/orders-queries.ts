import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "@kataria-syntex/app-core/api";
import {
  orderEnvelopeSchema,
  type OrderCursor,
  type OrderSortKey,
} from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import { invalidateAnalysisQueries } from "./analysis-queries";
import { fetchOrder, listOrders } from "./business-api";
import { appQueryClient } from "./query";

export type OrdersRegisterCriteria = {
  companyId: string;
  status?: OrderStatus;
  partyId?: string;
  denier?: string;
  q?: string;
  sort: OrderSortKey;
  direction: "asc" | "desc";
};

export function ordersPageQuery(
  account: string | null,
  criteria: OrdersRegisterCriteria,
) {
  return infiniteQueryOptions({
    queryKey: ["orders", account, criteria.companyId, "list", criteria],
    initialPageParam: undefined as OrderCursor | undefined,
    maxPages: 5,
    queryFn: ({ pageParam, signal }) =>
      listOrders({ ...criteria, cursor: pageParam, signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    getPreviousPageParam: (page) => page.prevCursor ?? undefined,
  });
}

export function orderDetailQuery(
  account: string | null,
  companyId: string | null,
  id: string,
) {
  return queryOptions({
    queryKey: ["orders", account, companyId, "detail", id],
    queryFn: ({ signal }) => fetchOrder(companyId ?? "", id, signal),
  });
}

/**
 * The order with its linked movements. The detail query keeps only the order
 * (the orders register writes an OrderRecord back into its cache after every
 * save), so the envelope gets its own entry instead of fighting that shape.
 * The revision is part of the key so a status change re-reads the movements.
 */
export function orderEnvelopeQuery(
  account: string | null,
  companyId: string | null,
  id: string,
  revision: number,
) {
  return queryOptions({
    queryKey: ["orders", account, companyId, "envelope", id, revision],
    queryFn: async ({ signal }) =>
      orderEnvelopeSchema.parse(
        await api<unknown>(
          `/orders/${encodeURIComponent(id)}?company=${encodeURIComponent(companyId ?? "")}`,
          { signal },
        ),
      ),
  });
}

/**
 * Marks the order registers and Match & Analysis stale after an order write.
 * Home overview lanes refresh through invalidateOverviewQueries.
 */
export async function invalidateOrderQueries(
  account: string | null,
  companyId: string | null,
) {
  await Promise.all([
    appQueryClient.invalidateQueries({
      queryKey: ["orders", account, companyId],
    }),
    invalidateAnalysisQueries(account, companyId),
  ]);
}
