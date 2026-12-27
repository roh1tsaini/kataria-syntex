import { fmtKg } from "@kataria-syntex/shared/format";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";

/** One badge tone per order status so lists, details and the process overview match. */
export function orderStatusBadgeVariant(
  status: OrderStatus,
): "default" | "warning" | "success" | "secondary" {
  switch (status) {
    case "completed":
      return "success";
    case "cancelled":
      return "secondary";
    default:
      return "default";
  }
}

/**
 * Weight ordered but not yet dispatched. Manual close and cancel stay allowed
 * while this is above zero; the confirmation only warns with the figure.
 */
export function orderPendingKg(order: OrderRecord): number {
  const progress = order.progress;
  const orderedKg =
    progress?.orderedKg ??
    order.lines.reduce((sum, line) => sum + (line.targetKg ?? 0), 0);
  const dispatchedKg = progress?.dispatchedKg ?? 0;
  return Math.max(0, Math.round((orderedKg - dispatchedKg) * 1000) / 1000);
}

export function orderPendingWarning(
  pendingKg: number,
  action: "complete" | "cancel",
): string {
  return `${fmtKg(pendingKg)} kg is still pending on this order. You can still ${action} it.`;
}
