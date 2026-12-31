import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { changeOrderStatus, fetchOrder } from "@/lib/business-api";

export type OrderCompletionReasonDraft = {
  orderId: string;
};

/**
 * The reopen's first step landed but its second did not: the order now sits
 * at Open, so staff must hear that exact state, not a generic failure.
 */
export class OrderReopenedError extends Error {
  readonly orderId: string;
  constructor(orderId: string) {
    super("Order was reopened to Open.");
    this.name = "OrderReopenedError";
    this.orderId = orderId;
  }
}

/**
 * Reopens an order completed in one step using the newest revision.
 */
export async function undoOrderCompletion(
  savedOrder: OrderRecord,
): Promise<OrderRecord> {
  // Undo from the newest copy: another edit or device may have moved the
  // order on since the notice appeared, and an old revision would conflict.
  const completedOrder = await fetchOrder(savedOrder.companyId, savedOrder.id);
  if (completedOrder.status !== "completed") return completedOrder;
  return changeOrderStatus(completedOrder.companyId, completedOrder.id, {
    status: "open",
    revision: completedOrder.revision,
    reason: null,
  });
}

/**
 * Attaches a completion reason to an already-completed order using the
 * existing revision-checked status endpoint.
 */
export async function saveOrderCompletionReason(
  completedOrder: OrderRecord,
  reasonText: string | null,
): Promise<OrderRecord> {
  const reopened = await changeOrderStatus(
    completedOrder.companyId,
    completedOrder.id,
    {
      status: "open",
      revision: completedOrder.revision,
      reason: null,
    },
  );
  try {
    return await changeOrderStatus(reopened.companyId, reopened.id, {
      status: "completed",
      revision: reopened.revision,
      reason: reasonText,
    });
  } catch {
    throw new OrderReopenedError(reopened.id);
  }
}

export function orderStatusLabel(status: OrderStatus): string {
  return {
    open: "Open",
    completed: "Completed",
    cancelled: "Cancelled",
  }[status];
}

/** A load failure that can never succeed on retry is not an error state. */
type OrderLoadFailure =
  { kind: "missing" } | { kind: "error"; message: string };

/**
 * A 404 means the order is gone for good, so it opens the not-found state
 * instead of a Retry button that would fail every time.
 */
export function orderLoadFailure(cause: unknown): OrderLoadFailure {
  return cause instanceof ApiError && cause.code === "not_found"
    ? { kind: "missing" }
    : { kind: "error", message: friendlyError(cause) };
}
