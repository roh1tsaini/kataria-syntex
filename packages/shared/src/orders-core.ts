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
export const MAX_ORDER_LINES = 100;

/** Live quantities an order traces across job work, already-packed cartons and dispatch. */
export type OrderProgress = {
  orderedKg: number;
  orderedCones: number;
  sentKg: number;
  sentCones: number;
  receivedKg: number;
  receivedCones: number;
  packedKg: number;
  packedCones: number;
  dispatchedKg: number;
  dispatchedCones: number;
};

export function emptyOrderProgress(): OrderProgress {
  return {
    orderedKg: 0,
    orderedCones: 0,
    sentKg: 0,
    sentCones: 0,
    receivedKg: 0,
    receivedCones: 0,
    packedKg: 0,
    packedCones: 0,
    dispatchedKg: 0,
    dispatchedCones: 0,
  };
}

export const ORDER_LINKED_RECORD_KINDS = [
  "job_work_send",
  "job_work_receive",
  "challan",
] as const;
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
