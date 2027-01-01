import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { changeOrderStatus, fetchOrder } from "@/lib/business-api";

/**
 * The reopen's first step landed but its second did not: the order now sits
 * at Open, so staff must hear that exact state, not a generic failure.
 */
export class OrderReopenedError extends Error {
  constructor() {
    super("This order is open again.");
  }
}

/** Opens an order again after completing or cancelling it by mistake. */
export async function undoOrderStatus(
  saved: OrderRecord,
): Promise<OrderRecord> {
  // From the newest copy: another edit or device may have moved the order on
  // since the notice appeared, and an old revision would conflict.
  const order = await fetchOrder(saved.companyId, saved.id);
  if (order.status !== saved.status) return order;
  return changeOrderStatus(order.companyId, order.id, {
    status: "open",
    revision: order.revision,
    reason: null,
  });
}

/** Writes why a completed or cancelled order was closed. */
export async function saveOrderReason(
  order: OrderRecord,
  reason: string | null,
): Promise<OrderRecord> {
  const { companyId, id, status } = order;
  const reopened = await changeOrderStatus(companyId, id, {
    status: "open",
    revision: order.revision,
    reason: null,
  });
  try {
    return await changeOrderStatus(companyId, id, {
      status,
      revision: reopened.revision,
      reason,
    });
  } catch {
    throw new OrderReopenedError();
  }
}

export function orderStatusLabel(status: OrderStatus): string {
  return {
    open: "Open",
    completed: "Completed",
    cancelled: "Cancelled",
  }[status];
}
