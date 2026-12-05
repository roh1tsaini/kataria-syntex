import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { OrderCursor, OrderSortKey } from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import { fetchOrder, listOrders } from "./business-api";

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
