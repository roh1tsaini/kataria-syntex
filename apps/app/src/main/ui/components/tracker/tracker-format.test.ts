import { describe, expect, test } from "bun:test";
import type {
  JobWorkLotStateRecord,
  JobWorkWorkerSummary,
  TrackerEntry,
} from "@kataria-syntex/shared/job-work-flow";
import {
  NOT_COUNTED_LABEL,
  buildStoryEvents,
  formatTrackerGood,
  formatTrackerQty,
  formatWeightDiff,
  trackerRowSubtitle,
  trackerRowTitle,
  workerWeightDiffKg,
} from "./tracker-format";

const baseEntry: TrackerEntry = {
  id: "line-1",
  kind: "order_row",
  date: "2026-12-01",
  refNo: "ORD-1",
  partyId: "party-1",
  partyName: "Shah Textiles",
  jobWorkerId: "worker-1",
  jobWorkerName: "Surat Dye Works",
  denier: "150/48",
  colorId: "color-1",
  colorName: "Red",
  orderId: "ord-1",
  lotNo: null,
  orderedCones: 100,
  orderedKg: 100,
  sentCones: 100,
  sentKg: 100,
  goodCones: 80,
  goodKg: 79.1,
  rejectedCones: 10,
  rejectedOpenCones: 4,
  lostCones: 2,
  lostKg: 2,
  deliveredCones: 50,
  deliveredKg: 49.5,
  leftCones: 50,
  leftKg: 50.5,
  weightDiffKg: 1.2,
  counted: true,
  stage: "ready",
  needs: { toSend: false, atWorker: false, ready: true },
};

describe("tracker formatting", () => {
  test("shows cones first and kg second and quieter", () => {
    expect(formatTrackerQty(100, 99.5)).toEqual({
      primary: "100",
      secondary: "99.5 kg",
      muted: false,
    });
    expect(formatTrackerQty(0, 700).primary).toBe("700 kg");
    expect(formatTrackerQty(null, 50)).toEqual({
      primary: "50 kg",
      secondary: null,
      muted: false,
    });
  });

  test("shows Not counted for unknown values instead of zero", () => {
    expect(
      formatTrackerGood({
        ...baseEntry,
        goodCones: 0,
        goodKg: 0,
        counted: false,
      }),
    ).toEqual({
      primary: NOT_COUNTED_LABEL,
      secondary: null,
      muted: true,
    });
    expect(
      formatTrackerGood({
        ...baseEntry,
        goodCones: 40,
        goodKg: null,
        counted: false,
      }),
    ).toEqual({
      primary: "40",
      secondary: NOT_COUNTED_LABEL,
      muted: false,
    });
    expect(formatWeightDiff(null)).toEqual({
      text: "-",
      muted: true,
    });
  });

  test("omits blank color and labels no-order rows honestly", () => {
    expect(
      trackerRowSubtitle({
        ...baseEntry,
        colorId: null,
        colorName: "Undyed",
      }),
    ).toBe("150/48");
    expect(
      trackerRowTitle({
        ...baseEntry,
        kind: "no_order_lot",
        lotNo: "103",
        partyName: null,
      }),
    ).toBe("No order · Lot 103");
  });

  test("computes worker weight diff only when closed, counted and weighted", () => {
    const baseWorker: JobWorkWorkerSummary = {
      jobWorkerId: "w-1",
      jobWorkerName: "Surat Dye Works",
      sentCones: 100,
      sentKg: 100,
      goodCones: 90,
      goodKg: 89.1,
      rejectedCones: 10,
      rejectedKg: 9.8,
      lostCones: 0,
      lostKg: 0,
      pendingCones: 0,
      pendingKg: 0,
      lotsOut: 0,
      conesOutNoOrder: 0,
      uncountedLots: 0,
      oldestOpenDate: null,
    };
    expect(workerWeightDiffKg(baseWorker)).toBe(1.1);
    expect(workerWeightDiffKg({ ...baseWorker, uncountedLots: 1 })).toBeNull();
    expect(workerWeightDiffKg({ ...baseWorker, pendingCones: 10 })).toBeNull();
    expect(workerWeightDiffKg({ ...baseWorker, sentKg: 0 })).toBeNull();
  });

  test("orders story events chronologically with links", () => {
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
          orderLineId: "line-1",
          orderNo: "ORD-1",
          partyName: "Shah Textiles",
          cones: 80,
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
    const events = buildStoryEvents({
      entry: baseEntry,
      lots: [lot1],
      forwardRedyes: [redyeLot],
      deliveries: [
        {
          challanId: "dc-1",
          challanNo: "DC1-1",
          date: "2026-12-08",
          cones: 50,
          netKg: 49.5,
        },
      ],
    });
    expect(events.map((event) => event.kind)).toEqual([
      "order",
      "send",
      "return",
      "redye",
      "delivery",
    ]);
    expect(events[0]?.links[0]?.to).toBe("/orders?task=detail:ord-1");
    expect(events[1]?.links[0]?.to).toBe("/job-work?task=view:rec-1");
    expect(events[3]?.links[0]?.to).toBe("/job-work?task=view:rec-2");
    expect(events[4]?.links[0]?.to).toBe("/challans?task=view:dc-1");
  });
});
