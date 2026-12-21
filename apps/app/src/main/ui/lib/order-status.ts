import { fmtKg } from "@kataria-syntex/shared/format";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";

/** One badge tone per order status so lists, details and the process overview match. */
export function orderStatusBadgeVariant(
  status: OrderStatus,
): "default" | "warning" | "success" | "secondary" {
  switch (status) {
    case "in_progress":
      return "warning";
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

/**
 * Reads an order's items in one line: the item count when there is more than
 * one line, then the first line's denier, color and targets. Orders and the
 * Home process list show the same words.
 */
export function orderLineSummary(order: OrderRecord): string {
  const line = order.lines[0];
  if (!line) return "No items";
  const facts = [
    line.denier,
    line.colorName || "Undyed",
    line.targetKg === null
      ? null
      : `Target about ${fmtKg(line.targetKg)}\u00A0kg`,
    line.targetCones === null ? null : `Target ${line.targetCones}\u00A0cones`,
  ]
    .filter(Boolean)
    // The space before each dot cannot break, so a wrapped line starts with
    // the next fact instead of a bare dot, and the clamped two lines of a
    // narrow cell never end on a separator with nothing after it.
    .join("\u00A0· ");
  return order.lines.length > 1
    ? `${order.lines.length}\u00A0items\u00A0· ${facts}`
    : facts;
}
