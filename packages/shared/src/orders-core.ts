export const ORDER_CREATE_OPERATION_SCOPE = "order_create";
/** Orders count under this prefix until the firm sets its own. */
export const DEFAULT_ORDER_PREFIX = "ORD";
export const ORDER_STATUSES = ["open", "completed", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** Orders one New order form can save together. */
export const MAX_ORDERS_PER_SAVE = 50;

export const ORDER_LINKED_RECORD_KINDS = ["job_work", "challan"] as const;
export type OrderLinkedRecordKind = (typeof ORDER_LINKED_RECORD_KINDS)[number];

/** One downstream document linked to an order, shown on its detail page. */
export type OrderLinkedRecord = {
  kind: OrderLinkedRecordKind;
  id: string;
  number: string;
  date: string;
  partyName: string;
  netKg: number;
  cones: number | null;
  status: string | null;
};

/** Existing candidates must already be scoped to the company, party and date. */
export function findDuplicateOrderMatches<
  T extends { denier: string; colorId: string | null; status: OrderStatus },
>(
  entry: { denier: string; colorId: string | null },
  existingMatches: readonly T[],
): T[] {
  const denier = entry.denier.trim().toLowerCase();
  return existingMatches.filter(
    (match) =>
      match.status === "open" &&
      match.denier.trim().toLowerCase() === denier &&
      (match.colorId || null) === (entry.colorId || null),
  );
}
