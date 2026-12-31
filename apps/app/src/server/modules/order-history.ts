/** How orders and order numbering read in History. */
import type {
  OrderNumberingSave,
  OrderRecord,
} from "@kataria-syntex/shared/orders";
import type { OrderStatus } from "@kataria-syntex/shared/orders-core";
import {
  historyChanges,
  showCount,
  showDay,
  showKg,
  type HistoryFields,
  type HistoryRecord,
} from "./history";

const ORDER_STATUS_NAMES: Record<OrderStatus, string> = {
  open: "Open",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** Unknown stored text is shown as it is rather than hidden. */
const statusName = (status: string) =>
  ORDER_STATUS_NAMES[status as OrderStatus] ?? status;

export function orderHistory(
  action: HistoryRecord["action"],
  order: { id: string; orderNo: string; companyId: string },
  changes?: HistoryRecord["changes"],
): HistoryRecord {
  return {
    area: "orders",
    action,
    entityId: order.id,
    companyId: order.companyId,
    title: `Order ${order.orderNo}`,
    changes,
  };
}

export type OrderState = { status: string; statusReason: string | null };

/** Status changes only: the order status and reason. */
export function orderStatusChanges(before: OrderState, after: OrderState) {
  const fields = (order: OrderState): HistoryFields => ({
    Status: statusName(order.status),
    Reason: order.statusReason,
  });
  return historyChanges(fields(before), fields(after));
}

/** Every field a person can change on an order, with names instead of ids. */
export function orderChanges(before: OrderRecord, after: OrderRecord) {
  const fields = (order: OrderRecord): HistoryFields => ({
    Date: showDay(order.date),
    "Delivery date": showDay(order.dueDate),
    Party: order.partyName,
    "Delivery address": order.deliveryLocationAddress,
    Denier: order.denier,
    Color: order.colorName,
    "Job worker": order.jobWorkerName,
    "Target kg": showKg(order.targetKg),
    "Target cones": showCount(order.targetCones),
    Notes: order.notes,
    Status: statusName(order.status),
  });
  return historyChanges(fields(before), fields(after));
}

type NumberingFields = Pick<
  OrderNumberingSave,
  "prefix" | "suffix" | "resetOnFinancialYear"
> & {
  nextNumber?: number;
};

const numberingFields = (value: NumberingFields): HistoryFields => ({
  Prefix: value.prefix,
  Suffix: value.suffix,
  "Restart each financial year": value.resetOnFinancialYear ? "Yes" : "No",
  "Next number": value.nextNumber ? String(value.nextNumber) : null,
});

export function orderNumberingHistory(
  action: HistoryRecord["action"],
  companyId: string,
  current: NumberingFields,
  previous?: NumberingFields,
): HistoryRecord {
  return {
    area: "orders",
    action,
    entityId: companyId,
    companyId,
    title: "Order numbers",
    changes: previous
      ? historyChanges(numberingFields(previous), numberingFields(current))
      : undefined,
  };
}
