export const ORDER_CREATE_OPERATION_SCOPE = "order_create";
export function formatOrderNumber(number: number): string {
  return `ORD-${number}`;
}
export const ORDER_STATUSES = [
  "open",
  "in_progress",
  "completed",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_YARN_TYPES = ["own_yarn", "party_yarn"] as const;
export type OrderYarnType = (typeof ORDER_YARN_TYPES)[number];
export const MAX_ORDER_LINES = 100;
export function deriveOrderStatus(
  lines: readonly { status: OrderStatus }[],
): OrderStatus {
  if (!lines.length) return "open";
  if (lines.every((line) => line.status === "cancelled")) return "cancelled";
  if (
    lines.every(
      (line) => line.status === "completed" || line.status === "cancelled",
    )
  )
    return "completed";
  if (lines.some((line) => line.status !== "open")) return "in_progress";
  return "open";
}

/** Existing candidates must already be scoped to the company, party and date. */
export function findDuplicateOrderMatches<
  T extends { denier: string; colorId: string | null; status: OrderStatus },
>(
  lines: readonly { denier: string; colorId: string | null }[],
  existingMatches: readonly T[],
): T[] {
  return existingMatches.filter(
    (match) =>
      (match.status === "open" || match.status === "in_progress") &&
      lines.some(
        (line) =>
          line.denier.trim().toLowerCase() ===
            match.denier.trim().toLowerCase() &&
          (line.colorId || null) === (match.colorId || null),
      ),
  );
}
