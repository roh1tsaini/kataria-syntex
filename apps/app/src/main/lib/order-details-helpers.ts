import { ApiError } from "@kataria-syntex/app-core/api";
import { friendlyError } from "@kataria-syntex/app-core/errors";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import { changeOrderStatus, fetchOrder } from "@/lib/business-api";

export type OrderCompletionReasonDraft = {
  orderId: string;
  previousOrder: OrderRecord;
};

/**
 * The reopen's first step landed but its second did not: the order now sits
 * at Open, so staff must hear that exact state, not a generic failure.
 */
export class OrderReopenedError extends Error {
  readonly orderId: string;
  constructor(orderId: string) {
    super(
      "Order was reopened to Open, but could not be moved back to In progress.",
    );
    this.name = "OrderReopenedError";
    this.orderId = orderId;
  }
}

/**
 * Reopens an order completed in one step back to its pre-completion line
 * statuses while keeping existing revision checks intact.
 */
export async function undoOrderCompletion(
  previousOrder: OrderRecord,
  savedOrder: OrderRecord,
): Promise<OrderRecord> {
  // Undo from the newest copy: another edit or device may have moved the
  // order on since the notice appeared, and an old revision would conflict.
  const completedOrder = await fetchOrder(savedOrder.companyId, savedOrder.id);
  if (completedOrder.status !== "completed") return completedOrder;
  const changedLines = previousOrder.lines.filter(
    (line) => line.status === "open" || line.status === "in_progress",
  );
  if (previousOrder.status === "open") {
    return changeOrderStatus(completedOrder.companyId, completedOrder.id, {
      target: "order",
      status: "open",
      revision: completedOrder.revision,
      reason: null,
    });
  }
  const [firstChanged] = changedLines;
  if (
    changedLines.length === previousOrder.lines.length &&
    changedLines.every((line) => line.status === "in_progress")
  ) {
    if (changedLines.length === 1 && firstChanged) {
      return changeOrderStatus(completedOrder.companyId, completedOrder.id, {
        target: "line",
        lineId: firstChanged.id,
        status: "in_progress",
        revision: completedOrder.revision,
        reason: null,
      });
    }
    const reopened = await changeOrderStatus(
      completedOrder.companyId,
      completedOrder.id,
      {
        target: "order",
        status: "open",
        revision: completedOrder.revision,
        reason: null,
      },
    );
    try {
      return await changeOrderStatus(reopened.companyId, reopened.id, {
        target: "order",
        status: "in_progress",
        revision: reopened.revision,
        reason: null,
      });
    } catch {
      throw new OrderReopenedError(reopened.id);
    }
  }
  let current = completedOrder;
  for (const line of changedLines) {
    current = await changeOrderStatus(current.companyId, current.id, {
      target: "line",
      lineId: line.id,
      status: line.status,
      revision: current.revision,
      reason: null,
    });
  }
  return current;
}

/**
 * Attaches a completion reason to an already-completed order using the
 * existing revision-checked status endpoint.
 */
export async function saveOrderCompletionReason(
  previousOrder: OrderRecord,
  completedOrder: OrderRecord,
  reasonText: string | null,
): Promise<OrderRecord> {
  const changedLines = previousOrder.lines.filter(
    (line) => line.status === "open" || line.status === "in_progress",
  );
  if (changedLines.length === 0) return completedOrder;
  let current = completedOrder;
  if (changedLines.length === previousOrder.lines.length) {
    current = await changeOrderStatus(current.companyId, current.id, {
      target: "order",
      status: "open",
      revision: current.revision,
      reason: null,
    });
  } else {
    for (const line of changedLines) {
      current = await changeOrderStatus(current.companyId, current.id, {
        target: "line",
        lineId: line.id,
        status: "open",
        revision: current.revision,
        reason: null,
      });
    }
  }
  return changeOrderStatus(current.companyId, current.id, {
    target: "order",
    status: "completed",
    revision: current.revision,
    reason: reasonText,
  });
}

export function orderStatusLabel(status: OrderStatus): string {
  return {
    open: "Open",
    in_progress: "In progress",
    completed: "Completed",
    cancelled: "Cancelled",
  }[status];
}

/** A load failure that can never succeed on retry is not an error state. */
export type OrderLoadFailure =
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
