import { describe, expect, test } from "bun:test";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import {
  buildOrderHistoryRows,
  computeOrderRowLeft,
  type HistoryOrder,
} from "./order-history-format";

const order: HistoryOrder = {
  id: "ord-1",
  date: "2026-12-01",
  status: "open",
  targetCones: 100,
  targetKg: 100,
  colorName: "Red",
  jobWorkerName: "Surat Dye Works",
};

describe("order history rows", () => {
  test("computes left quantity for open, completed and cancelled orders", () => {
    expect(computeOrderRowLeft("open", 100, 200, 40, 80)).toEqual({
      leftCones: 60,
      leftKg: 120,
    });
    expect(computeOrderRowLeft("completed", 100, 200, 40, 80)).toEqual({
      leftCones: null,
      leftKg: null,
    });
    expect(computeOrderRowLeft("cancelled", 100, 200, 0, 0)).toEqual({
      leftCones: null,
      leftKg: null,
    });
  });

  test("builds oldest-first event rows with separate reject row and links", () => {
    const lot1: JobWorkLotStateRecord = {
      id: "lot-1",
      recordId: "rec-1",
      challanNo: "JW1-1",
      makeChallan: true,
      position: 0,
      lotNo: "102",
      denier: "150/48",
      colorId: "color-1",
      colorLabel: "Red",
      jobWorkerId: "worker-1",
      jobWorkerName: "Surat Dye Works",
      date: "2026-12-03",
      sentCones: 80,
      sentKg: 80,
      isRedye: false,
      closedAt: "2026-12-05T10:00:00.000Z",
      updatedAt: "2026-12-05T10:00:00.000Z",
      lostCones: 0,
      lostKg: 0,
      rejectsRemovedCones: 0,
      state: "returned",
      counted: true,
      hasReturn: true,
      returnedCones: 80,
      returnedKg: 79.1,
      goodCones: 70,
      goodKg: 69.3,
      rejectedCones: 10,
      rejectedKg: 9.8,
      pendingCones: 0,
      pendingKg: 0,
      availableRejectsCones: 4,
      weightDiffKg: 0.9,
      redyedFromCones: 6,
      allocations: [
        {
          orderId: "ord-1",
          orderNo: "ORD-1",
          partyName: "Shah Textiles",
          cones: 50,
        },
        {
          orderId: "ord-2",
          orderNo: "ORD-2",
          partyName: "Shah Textiles",
          cones: 30,
        },
      ],
      redyeOf: [],
      returns: [
        {
          id: "ret-1",
          lotId: "lot-1",
          date: "2026-12-05",
          cones: 80,
          kg: 79.1,
          rejectedCones: 10,
          rejectedKg: 9.8,
          note: "Patchy shade",
          createdBy: "u-1",
          createdAt: "2026-12-05T10:00:00.000Z",
        },
      ],
    };
    const redyeLot: JobWorkLotStateRecord = {
      ...lot1,
      id: "lot-2",
      recordId: "rec-2",
      challanNo: null,
      makeChallan: false,
      lotNo: "104",
      jobWorkerId: "worker-2",
      jobWorkerName: "Om Dyeing",
      date: "2026-12-06",
      sentCones: 6,
      sentKg: null,
      isRedye: true,
      closedAt: null,
      state: "out",
      hasReturn: false,
      returnedCones: null,
      returnedKg: null,
      goodCones: null,
      goodKg: null,
      rejectedCones: 0,
      rejectedKg: 0,
      pendingCones: 6,
      pendingKg: null,
      availableRejectsCones: 0,
      weightDiffKg: null,
      redyedFromCones: 0,
      allocations: [],
      redyeOf: [{ lotId: "lot-1", lotNo: "102", cones: 6 }],
      returns: [],
    };
    const rows = buildOrderHistoryRows({
      order,
      lots: [lot1, redyeLot],
      deliveries: [
        {
          challanId: "dc-1",
          challanNo: "DC1-1",
          date: "2026-12-08",
          cones: 50,
          netKg: 49.5,
        },
      ],
      linkedRecords: [
        {
          kind: "job_work",
          id: "rec-1",
          number: "JW1-1",
          date: "2026-12-03",
          partyName: "Surat Dye Works",
          status: "returned",
          netKg: 80,
          cones: 80,
        },
        {
          kind: "challan",
          id: "dc-extra",
          number: "DC1-2",
          date: "2026-12-09",
          partyName: "Shah Textiles",
          status: "delivered",
          netKg: 10,
          cones: 10,
        },
      ],
    });
    expect(rows.map((item) => item.what)).toEqual([
      "Ordered",
      "Sent",
      "Returned",
      "Rejected",
      "Sent for re-dyeing",
      "Delivered",
      "Delivered",
    ]);
    expect(rows[0]?.href).toBeNull();
    expect(rows[1]?.recordLabel).toBe("JW1-1");
    expect(rows[1]?.href).toBe("/job-work?task=view:rec-1");
    expect(rows[1]?.note).toBe("Lot 102 · 50 of 80 cones");
    expect(rows[2]?.cones).toBe(70);
    expect(rows[2]?.weightKg).toBe(69.3);
    expect(rows[2]?.note).toBe("Lot 102 · Patchy shade");
    expect(rows[3]?.cones).toBe(10);
    expect(rows[3]?.danger).toBe(true);
    expect(rows[4]?.recordLabel).toBe("Lot 104");
    expect(rows[4]?.note).toBe("From Lot 102 · Om Dyeing");
    expect(rows[5]?.href).toBe("/challans?task=view:dc-1");
    expect(rows[6]?.recordLabel).toBe("DC1-2");
    expect(rows[6]?.href).toBe("/challans?task=view:dc-extra");
  });

  test("marks uncounted returns clearly without printing zero", () => {
    const lot: JobWorkLotStateRecord = {
      id: "lot-u",
      recordId: "rec-u",
      challanNo: "JW1-9",
      makeChallan: true,
      position: 0,
      lotNo: "109",
      denier: "150/48",
      colorId: null,
      colorLabel: "",
      jobWorkerId: "worker-1",
      jobWorkerName: "Surat Dye Works",
      date: "2026-12-02",
      sentCones: 40,
      sentKg: null,
      isRedye: false,
      closedAt: "2026-12-04T09:00:00.000Z",
      updatedAt: "2026-12-04T09:00:00.000Z",
      lostCones: 0,
      lostKg: 0,
      rejectsRemovedCones: 0,
      state: "returned",
      counted: false,
      hasReturn: true,
      returnedCones: null,
      returnedKg: null,
      goodCones: null,
      goodKg: null,
      rejectedCones: 0,
      rejectedKg: 0,
      pendingCones: 0,
      pendingKg: 0,
      availableRejectsCones: 0,
      weightDiffKg: null,
      redyedFromCones: 0,
      allocations: [],
      redyeOf: [],
      returns: [
        {
          id: "ret-u",
          lotId: "lot-u",
          date: "2026-12-04",
          cones: null,
          kg: null,
          rejectedCones: 0,
          rejectedKg: 0,
          note: "",
          createdBy: "u-1",
          createdAt: "2026-12-04T09:00:00.000Z",
        },
      ],
    };
    const rows = buildOrderHistoryRows({
      order,
      lots: [lot],
      deliveries: [],
      linkedRecords: [],
    });
    const returned = rows.find((item) => item.what === "Returned");
    expect(returned?.cones).toBeNull();
    expect(returned?.weightKg).toBeNull();
    expect(returned?.note).toBe("Not counted · Lot 109");

    // Rejects nobody weighed, and rejects taken off after midnight in India.
    const [back] = lot.returns ?? [];
    const settled = buildOrderHistoryRows({
      order,
      lots: [
        {
          ...lot,
          closedAt: "2026-12-04T20:00:00.000Z",
          lostCones: 2,
          rejectsRemovedCones: 3,
          returns: back && [{ ...back, cones: 38, rejectedCones: 3 }],
        },
      ],
      deliveries: [],
      linkedRecords: [],
    });
    const event = (what: string) => settled.find((item) => item.what === what);
    expect(event("Rejected")).toMatchObject({ cones: 3, weightKg: null });
    expect(event("Lost")).toMatchObject({ cones: 2, weightKg: null });
    expect(event("Rejects removed")?.date).toBe("2026-12-04");
    expect(
      buildOrderHistoryRows({
        order,
        lots: [
          {
            ...lot,
            closedAt: null,
            rejectsRemovedCones: 3,
            returns: back && [{ ...back, cones: 38, rejectedCones: 3 }],
          },
        ],
        deliveries: [],
        linkedRecords: [],
      }).map((item) => item.what),
    ).toEqual(["Ordered", "Sent", "Returned", "Rejected", "Rejects removed"]);
  });
});
