import { describe, expect, test } from "bun:test";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import {
  orderPendingKg,
  orderPendingWarning,
} from "../../src/main/ui/lib/order-status";

const order: OrderRecord = {
  id: "ord-1",
  companyId: "comp-1",
  orderNo: "ORD-1",
  number: 1,
  date: "2026-11-24",
  dueDate: null,
  partyId: "party-1",
  partyName: "Shah Textiles",
  deliveryLocationId: null,
  deliveryLocationAddress: null,
  denier: "150/48",
  colorId: null,
  colorName: null,
  jobWorkerId: null,
  jobWorkerName: null,
  targetKg: 125,
  targetCones: 60,
  notes: null,
  status: "open",
  statusReason: null,
  statusChangedAt: null,
  finishedBy: null,
  revision: 1,
  progress: {
    orderedCones: 60,
    orderedKg: 125,
    sentCones: 0,
    sentKg: 0,
    toSendCones: 60,
    toSendKg: 125,
    pendingCones: 0,
    pendingKg: 0,
    goodCones: 0,
    goodKg: 0,
    readyCones: 0,
    readyKg: 0,
    rejectedCones: 0,
    rejectedOpenCones: 0,
    lostCones: 0,
    lostKg: 0,
    deliveredCones: 40,
    deliveredKg: 80,
    counted: true,
    hasReturn: false,
    hasOpenLot: false,
  },
  createdAt: "2026-11-24T00:00:00.000Z",
  updatedAt: "2026-11-24T00:00:00.000Z",
};

describe("order pending warning", () => {
  test("shows the exact pending weight and still allows closing", () => {
    expect(orderPendingKg(order)).toBe(45);
    expect(orderPendingWarning(orderPendingKg(order), "cancel")).toBe(
      "45 kg is still pending on this order. You can still cancel it.",
    );
    expect(orderPendingWarning(orderPendingKg(order), "complete")).toBe(
      "45 kg is still pending on this order. You can still complete it.",
    );
  });

  test("never goes below zero and falls back to target weight without progress", () => {
    const progress = order.progress;
    if (!progress) throw new Error("Expected order progress");
    expect(
      orderPendingKg({
        ...order,
        progress: { ...progress, deliveredKg: 200 },
      }),
    ).toBe(0);
    const withoutProgress: OrderRecord = { ...order };
    delete withoutProgress.progress;
    expect(orderPendingKg(withoutProgress)).toBe(125);
  });
});
