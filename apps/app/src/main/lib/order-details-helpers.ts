import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { warmLater } from "@/lib/warm-code";

// Home lists orders but checks a whole one only when it is changed, so the
// schemas behind these two calls stay out of its first load.
const orderApi = () => import("@/lib/business-api");
warmLater(orderApi);

export async function fetchOrder(
  companyId: string,
  id: string,
): Promise<OrderRecord> {
  return (await orderApi()).fetchOrder(companyId, id);
}

export async function changeOrderStatus(
  ...args: Parameters<typeof import("@/lib/business-api").changeOrderStatus>
): Promise<OrderRecord> {
  return (await orderApi()).changeOrderStatus(...args);
}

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
