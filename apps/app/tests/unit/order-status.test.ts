import { describe, expect, test } from "bun:test";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import {
  orderPendingKg,
  orderPendingWarning,
} from "../../src/main/ui/lib/order-status";

const order: OrderRecord = {
  id: "ord-1",
  companyId: "comp-1",
  number: 1,
  date: "2026-11-24",
  dueDate: null,
  partyId: "party-1",
  partyName: "Shah Textiles",
  deliveryLocationId: null,
  deliveryLocationName: null,
  deliveryLocationAddress: null,
  notes: null,
  status: "in_progress",
  statusReason: null,
  statusChangedAt: null,
  revision: 1,
  lines: [
    {
      id: "line-1",
      position: 0,
      denier: "150/48",
      colorId: null,
      colorName: null,
      jobWorkerId: null,
      jobWorkerName: null,
      targetKg: 125,
      targetCones: 60,
      notes: null,
      status: "in_progress",
      statusReason: null,
      statusChangedAt: null,
    },
  ],
  progress: {
    orderedKg: 125,
    orderedCones: 60,
    sentKg: 0,
    sentCones: 0,
    receivedKg: 0,
    receivedCones: 0,
    packedKg: 0,
    packedCones: 0,
    dispatchedKg: 80,
    dispatchedCones: 40,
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

  test("never goes below zero and falls back to line targets without progress", () => {
    const progress = order.progress;
    if (!progress) throw new Error("Expected order progress");
    expect(
      orderPendingKg({
        ...order,
        progress: { ...progress, dispatchedKg: 200 },
      }),
    ).toBe(0);
    const withoutProgress: OrderRecord = { ...order };
    delete withoutProgress.progress;
    expect(orderPendingKg(withoutProgress)).toBe(125);
  });
});
