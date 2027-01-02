export const ORDER_CREATE_OPERATION_SCOPE = "order_create";
/** Orders count under this prefix until the firm sets its own. */
export const DEFAULT_ORDER_PREFIX = "ORD";
export const ORDER_STATUSES = ["open", "completed", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** Orders one New order form can save together. */
export const MAX_ORDERS_PER_SAVE = 50;

export const ORDER_LINKED_RECORD_KINDS = ["job_work", "challan"] as const;
type OrderLinkedRecordKind = (typeof ORDER_LINKED_RECORD_KINDS)[number];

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

type OrderYarn = { denier: string; colorId: string | null };

/** The same denier in the same color, or both without one. */
export const isSameYarn = (a: OrderYarn, b: OrderYarn): boolean =>
  a.denier.trim().toLowerCase() === b.denier.trim().toLowerCase() &&
  (a.colorId || null) === (b.colorId || null);

type OrderEdit = OrderYarn & {
  date: string;
  partyId: string;
  deliveryLocationId: string | null;
  jobWorkerId: string | null;
  targetCones: number | null;
  targetKg: number | null;
  notes: string | null;
  revision: number;
};

/** An order already holds this edit: the same save again after a lost answer. */
export const isSavedEdit = (order: OrderEdit, edit: OrderEdit): boolean =>
  order.revision > edit.revision &&
  order.date === edit.date &&
  order.partyId === edit.partyId &&
  order.deliveryLocationId === edit.deliveryLocationId &&
  order.denier === edit.denier &&
  order.colorId === edit.colorId &&
  order.jobWorkerId === edit.jobWorkerId &&
  order.targetCones === edit.targetCones &&
  order.targetKg === edit.targetKg &&
  order.notes === edit.notes;

/** Existing candidates must already be scoped to the company, party and date. */
export function findDuplicateOrderMatches<
  T extends OrderYarn & { status: OrderStatus },
>(entry: OrderYarn, existingMatches: readonly T[]): T[] {
  return existingMatches.filter(
    (match) => match.status === "open" && isSameYarn(match, entry),
  );
}
