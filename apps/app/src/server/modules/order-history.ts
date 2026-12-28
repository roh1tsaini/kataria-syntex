/** How orders read in History. */
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import {
  formatOrderNumber,
  type OrderStatus,
} from "@kataria-syntex/shared/orders-core";
import {
  historyChanges,
  historyRowChanges,
  showCount,
  showDay,
  showKg,
  type HistoryRecord,
} from "./history";

const ORDER_STATUS_NAMES: Record<OrderStatus, string> = {
  open: "Open",
  completed: "Completed",
  cancelled: "Cancelled",
};
/** A finished row reads `Finished`, as on the Orders screen. */
const ROW_STATUS_NAMES: Record<OrderStatus, string> = {
  open: "Open",
  completed: "Finished",
  cancelled: "Cancelled",
};

/** Unknown stored text is shown as it is rather than hidden. */
const statusName = (names: Record<OrderStatus, string>, status: string) =>
  names[status as OrderStatus] ?? status;

export function orderHistory(
  action: HistoryRecord["action"],
  order: { id: string; number: number; companyId: string },
  changes?: HistoryRecord["changes"],
): HistoryRecord {
  return {
    area: "orders",
    action,
    entityId: order.id,
    companyId: order.companyId,
    title: `Order ${formatOrderNumber(order.number)}`,
    changes,
  };
}

export type RowState = {
  id: string;
  position: number;
  status: string;
  statusReason: string | null;
};
export type OrderState = { status: string; statusReason: string | null };

/** Status changes only: the order itself and each row, numbered from 1. */
export function orderStatusChanges(
  before: OrderState,
  after: OrderState,
  rowsBefore: readonly RowState[],
  rowsAfter: readonly RowState[],
) {
  const orderFields = (order: OrderState) => ({
    Status: statusName(ORDER_STATUS_NAMES, order.status),
    Reason: order.statusReason,
  });
  return [
    ...historyChanges(orderFields(before), orderFields(after)),
    ...historyRowChanges<RowState>(rowsBefore, rowsAfter, {
      id: (row) => row.id,
      name: (row) => `Row ${row.position + 1}`,
      fields: (row) => ({
        status: statusName(ROW_STATUS_NAMES, row.status),
        reason: row.statusReason,
      }),
      summary: (row) => statusName(ROW_STATUS_NAMES, row.status),
    }),
  ];
}

type Line = OrderRecord["lines"][number];

function lineSummary(line: Line): string {
  return [
    line.denier,
    line.colorName,
    line.jobWorkerName,
    showKg(line.targetKg),
    line.targetCones === null ? null : `${showCount(line.targetCones)} cones`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Every field a person can change on an order, with names instead of ids. */
export function orderChanges(before: OrderRecord, after: OrderRecord) {
  const orderFields = (order: OrderRecord) => ({
    Date: showDay(order.date),
    "Due date": showDay(order.dueDate),
    Party: order.partyName,
    "Delivery address": order.deliveryLocationAddress,
    Notes: order.notes,
    Status: statusName(ORDER_STATUS_NAMES, order.status),
  });
  return [
    ...historyChanges(orderFields(before), orderFields(after)),
    ...historyRowChanges<Line>(before.lines, after.lines, {
      id: (line) => line.id,
      name: (_line, index) => `Row ${index + 1}`,
      fields: (line) => ({
        denier: line.denier,
        color: line.colorName,
        "job worker": line.jobWorkerName,
        "target kg": showKg(line.targetKg),
        "target cones": showCount(line.targetCones),
        status: statusName(ROW_STATUS_NAMES, line.status),
      }),
      summary: lineSummary,
    }),
  ];
}
