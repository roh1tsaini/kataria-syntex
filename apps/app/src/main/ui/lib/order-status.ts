import type { OrderStatus } from "@kataria-syntex/shared";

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
