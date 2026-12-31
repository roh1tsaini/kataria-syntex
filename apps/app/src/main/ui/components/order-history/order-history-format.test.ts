import { describe, expect, test } from "bun:test";
import type { OrderRowProgress } from "@kataria-syntex/shared/flow-core";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import { slashTitle } from "@/ui/components/heading-text";
import {
  NOT_COUNTED_LABEL,
  buildOrderHistoryEvents,
  computeOrderRowLeft,
  computeOrderSummaryTotals,
  formatHistoryGood,
  formatHistoryQty,
  formatWeightDiff,
  historyRowSubtitle,
  historyRowTitle,
  type OrderHistoryRow,
} from "./order-history-format";

const baseRow: OrderHistoryRow = {
  id: "line-1",
  orderId: "ord-1",
  date: "2026-12-01",
  refNo: "ORD-1",
  partyName: "Shah Textiles",
  denier: "150/48",
  colorId: "color-1",
  colorName: "Red",
  orderedCones: 100,
  orderedKg: 100,
  sentCones: 100,
  sentKg: 100,
  goodCones: 80,
  goodKg: 79.1,
  rejectedOpenCones: 4,
  lostCones: 2,
  lostKg: 2,
  deliveredCones: 50,
  deliveredKg: 49.5,
  leftCones: 50,
  leftKg: 50.5,
  weightDiffKg: 1.2,
  counted: true,
  hasReturn: true,
  stage: "ready",
};

const emptyProgress: OrderRowProgress = {
  orderedCones: 100,
  orderedKg: 100,
  sentCones: 0,
  sentKg: 0,
  toSendCones: 100,
  toSendKg: 100,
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
  deliveredCones: 0,
  deliveredKg: 0,
  counted: true,
  hasReturn: false,
  hasOpenLot: false,
};

describe("order history formatting", () => {
  test("shows cones first and kg second and quieter", () => {
    expect(formatHistoryQty(100, 99.5)).toEqual({
      primary: "100",
      secondary: "99.5 kg",
      muted: false,
    });
    expect(formatHistoryQty(0, 700).primary).toBe("700 kg");
    expect(formatHistoryQty(null, 50)).toEqual({
      primary: "50 kg",
      secondary: null,
      muted: false,
    });
  });

  test("shows Not counted for unknown values instead of zero", () => {
    expect(
      formatHistoryGood({
        ...baseRow,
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
      formatHistoryGood({
        ...baseRow,
        goodCones: 40,
        goodKg: 0,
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
    expect(formatWeightDiff(null, { uncounted: true })).toEqual({
      text: NOT_COUNTED_LABEL,
      muted: true,
    });
  });

  test("omits blank color and formats title", () => {
    expect(
      historyRowSubtitle({
        ...baseRow,
        colorId: null,
        colorName: "Undyed",
      }),
    ).toBe("150/48");
    expect(historyRowTitle(baseRow)).toBe(slashTitle("ORD-1", "Shah Textiles"));
  });

  test("computes left quantity and summary totals excluding cancelled lines", () => {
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

    const totals = computeOrderSummaryTotals([
      {
        status: "open",
        targetCones: 100,
        targetKg: 100,
        progress: {
          ...emptyProgress,
          sentCones: 100,
          sentKg: 100,
          goodCones: 80,
          goodKg: 79.1,
          rejectedOpenCones: 4,
          lostCones: 2,
          lostKg: 2,
          deliveredCones: 50,
          deliveredKg: 49.5,
          hasReturn: true,
        },
        weightDiffKg: 1.5,
      },
      {
        status: "cancelled",
        targetCones: 50,
        targetKg: 50,
        progress: {
          ...emptyProgress,
          orderedCones: 50,
          orderedKg: 50,
        },
        weightDiffKg: 5,
      },
    ]);
    expect(totals).toMatchObject({
      orderedCones: 100,
      orderedKg: 100,
      sentCones: 100,
      goodCones: 80,
      rejectedOpenCones: 4,
      lostCones: 2,
      deliveredCones: 50,
      leftCones: 50,
      leftKg: 50.5,
      weightDiffKg: 1.5,
      counted: true,
      hasReturn: true,
    });
  });

  test("orders history events chronologically with links", () => {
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
    const events = buildOrderHistoryEvents({
      row: baseRow,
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
