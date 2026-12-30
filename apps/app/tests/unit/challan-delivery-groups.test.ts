import { describe, expect, test } from "bun:test";
import type { OrderRowProgress } from "@kataria-syntex/shared/flow-core";
import type { JobWorkLotStateRecord } from "@kataria-syntex/shared/job-work-flow";
import {
  defaultConesForOrderRow,
  groupChallanRows,
  groupProgressSummary,
  isOrderRowReady,
  pickDefaultReturnedLot,
  reopenCountForEdit,
  reopenWarningText,
  validateDeliveryBox,
} from "../../src/main/ui/components/challan-delivery-groups";

function makeProgress(
  overrides: Partial<OrderRowProgress> = {},
): OrderRowProgress {
  return {
    orderedCones: 100,
    orderedKg: null,
    sentCones: 100,
    sentKg: 0,
    toSendCones: 0,
    toSendKg: null,
    pendingCones: 0,
    pendingKg: 0,
    goodCones: 95,
    goodKg: 0,
    readyCones: 95,
    readyKg: 0,
    rejectedCones: 5,
    rejectedOpenCones: 5,
    lostCones: 0,
    lostKg: 0,
    deliveredCones: 0,
    deliveredKg: 0,
    counted: true,
    hasReturn: true,
    hasOpenLot: false,
    ...overrides,
  };
}

function makeLot(
  overrides: Partial<JobWorkLotStateRecord> = {},
): JobWorkLotStateRecord {
  return {
    id: "lot-1",
    recordId: "jw-1",
    challanNo: "JW1-1",
    makeChallan: true,
    position: 0,
    lotNo: "101",
    denier: "150/48",
    colorId: "col-red",
    colorLabel: "Red",
    jobWorkerId: "jw-worker",
    jobWorkerName: "Surat Dye Works",
    date: "2026-12-20",
    sentCones: 100,
    sentKg: 100,
    isRedye: false,
    closedAt: "2026-12-22T10:00:00.000Z",
    lostCones: 0,
    lostKg: 0,
    rejectsRemovedCones: 0,
    state: "returned",
    counted: true,
    hasReturn: true,
    returnedCones: 100,
    returnedKg: 99,
    goodCones: 95,
    goodKg: 94,
    rejectedCones: 5,
    rejectedKg: 5,
    pendingCones: 0,
    pendingKg: 0,
    availableRejectsCones: 5,
    weightDiffKg: 1,
    redyedFromCones: 0,
    allocations: [],
    redyeOf: [],
    ...overrides,
  };
}

describe("pickDefaultReturnedLot", () => {
  test("ignores lots without returns", () => {
    const out = makeLot({
      id: "l-out",
      lotNo: "101",
      hasReturn: false,
      state: "out",
      goodCones: null,
      returnedCones: null,
    });
    expect(pickDefaultReturnedLot([out])).toBeNull();
  });

  test("prefers counted returned lot with yarn left over empty or smaller lots", () => {
    const empty = makeLot({
      id: "l-empty",
      lotNo: "101",
      goodCones: 0,
      returnedCones: 5,
      rejectedCones: 5,
    });
    const small = makeLot({
      id: "l-small",
      lotNo: "102",
      goodCones: 20,
      returnedCones: 20,
      rejectedCones: 0,
    });
    const big = makeLot({
      id: "l-big",
      lotNo: "103",
      goodCones: 75,
      returnedCones: 80,
      rejectedCones: 5,
    });
    expect(pickDefaultReturnedLot([empty, small, big])?.id).toBe("l-big");
  });
});

describe("groupProgressSummary", () => {
  test("shows cones ready for counted returns and suggests finish when met", () => {
    const summary = groupProgressSummary(
      {
        orderLineId: "line-1",
        progress: makeProgress({ goodCones: 95, deliveredCones: 0 }),
        priorThisChallan: { cones: 0, netKg: 0 },
        boxes: [
          {
            key: "b1",
            boxNo: "",
            cones: "75",
            grossKg: "80",
            packingTareKg: "5",
            skipTareIds: [],
            packType: "box",
            bags: "",
          },
        ],
      },
      [],
    );
    expect(summary.primaryText).toBe("75 of 95 cones ready");
    expect(summary.tone).toBe("neutral");
    expect(summary.suggest).toBe("keep");
    expect(summary.overNote).toBeNull();
    expect(summary.askText).toBeNull();

    const complete = groupProgressSummary(
      {
        orderLineId: "line-1",
        progress: makeProgress({ goodCones: 95, deliveredCones: 0 }),
        priorThisChallan: { cones: 0, netKg: 0 },
        boxes: [
          {
            key: "b1",
            boxNo: "",
            cones: "95",
            grossKg: "100",
            packingTareKg: "5",
            skipTareIds: [],
            packType: "box",
            bags: "",
          },
        ],
      },
      [],
    );
    expect(complete.primaryText).toBe("95 of 95 cones ready");
    expect(complete.tone).toBe("ok");
    expect(complete.suggest).toBe("finish");
  });

  test("shows sent count and asks to finish when return was not counted", () => {
    const summary = groupProgressSummary(
      {
        orderLineId: "line-1",
        progress: makeProgress({
          counted: false,
          goodCones: 0,
          sentCones: 100,
          deliveredCones: 0,
        }),
        priorThisChallan: { cones: 0, netKg: 0 },
        boxes: [
          {
            key: "b1",
            boxNo: "",
            cones: "95",
            grossKg: "100",
            packingTareKg: "5",
            skipTareIds: [],
            packType: "box",
            bags: "",
          },
        ],
      },
      [],
    );
    expect(summary.primaryText).toBe("95 of 100 sent");
    expect(summary.suggest).toBe("ask");
    expect(summary.askText).toBe("Sent 100, delivering 95. Finish this row?");
  });

  test("allows over-delivery with a calm note", () => {
    const summary = groupProgressSummary(
      {
        orderLineId: "line-1",
        progress: makeProgress({ goodCones: 95, deliveredCones: 0 }),
        priorThisChallan: { cones: 0, netKg: 0 },
        boxes: [
          {
            key: "b1",
            boxNo: "",
            cones: "102",
            grossKg: "107",
            packingTareKg: "5",
            skipTareIds: [],
            packType: "box",
            bags: "",
          },
        ],
      },
      [],
    );
    expect(summary.overNote).toBe("7 more than the 95 ready.");
    expect(summary.suggest).toBe("finish");
  });

  test("keeps open when a lot is still at a job worker", () => {
    const summary = groupProgressSummary(
      {
        orderLineId: "line-1",
        progress: makeProgress({
          hasOpenLot: true,
          pendingCones: 20,
          goodCones: 80,
        }),
        priorThisChallan: { cones: 0, netKg: 0 },
        boxes: [
          {
            key: "b1",
            boxNo: "",
            cones: "80",
            grossKg: "85",
            packingTareKg: "5",
            skipTareIds: [],
            packType: "box",
            bags: "",
          },
        ],
      },
      [],
    );
    expect(summary.suggest).toBe("keep");
  });

  test("subtracts priorThisChallan while editing", () => {
    const summary = groupProgressSummary(
      {
        orderLineId: "line-1",
        progress: makeProgress({ goodCones: 95, deliveredCones: 95 }),
        priorThisChallan: { cones: 95, netKg: 90 },
        boxes: [
          {
            key: "b1",
            boxNo: "1",
            cones: "70",
            grossKg: "75",
            packingTareKg: "5",
            skipTareIds: [],
            packType: "box",
            bags: "",
          },
        ],
      },
      [],
    );
    expect(summary.primaryText).toBe("70 of 95 cones ready");
    expect(summary.suggest).toBe("keep");
  });
});

describe("groupChallanRows & helpers", () => {
  test("groups rows sharing order line, lot and yarn", () => {
    const groups = groupChallanRows([
      {
        key: "r1",
        boxNo: "1",
        lotNo: "101",
        denier: "150/48",
        colorId: "c1",
        colorLabel: "Red",
        bags: "",
        cones: "50",
        grossKg: "52",
        packingTareKg: "2",
        skipTareIds: [],
        packType: "box",
        orderId: "o1",
        orderLineId: "l1",
        lotId: "lot1",
      },
      {
        key: "r2",
        boxNo: "2",
        lotNo: "101",
        denier: "150/48",
        colorId: "c1",
        colorLabel: "Red",
        bags: "",
        cones: "45",
        grossKg: "47",
        packingTareKg: "2",
        skipTareIds: [],
        packType: "box",
        orderId: "o1",
        orderLineId: "l1",
        lotId: "lot1",
      },
      {
        key: "r3",
        boxNo: "3",
        lotNo: "102",
        denier: "75/36",
        colorId: null,
        colorLabel: "",
        bags: "",
        cones: "30",
        grossKg: "32",
        packingTareKg: "2",
        skipTareIds: [],
        packType: "box",
        orderId: null,
        orderLineId: null,
        lotId: null,
      },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.rows).toHaveLength(2);
    expect(groups[1]?.rows).toHaveLength(1);
  });

  test("counts rows reopened on edit and formats clear messages", () => {
    const count = reopenCountForEdit(
      ["line-1", "line-2"],
      [
        { orderLineId: "line-1", finishRow: true },
        { orderLineId: "line-2", finishRow: false },
      ],
    );
    expect(count).toBe(1);
    expect(reopenWarningText(1, "edit")).toBe(
      "Saving will reopen 1 order row that this challan finished.",
    );
    expect(reopenWarningText(2, "delete")).toBe(
      "The entry moves to the Recycle bin. 2 order rows finished by this challan will be reopened.",
    );
  });

  test("validates only weight as required for a delivery box", () => {
    expect(
      validateDeliveryBox(
        {
          key: "b1",
          boxNo: "",
          cones: "",
          grossKg: "",
          packingTareKg: "",
          skipTareIds: [],
          packType: "box",
          bags: "",
        },
        [],
      ).grossKg,
    ).toBeDefined();
    expect(
      validateDeliveryBox(
        {
          key: "b1",
          boxNo: "",
          cones: "",
          grossKg: "10",
          packingTareKg: "",
          skipTareIds: [],
          packType: "box",
          bags: "",
        },
        [],
      ),
    ).toEqual({});
    expect(
      validateDeliveryBox(
        {
          key: "b1",
          boxNo: "",
          cones: "",
          grossKg: "5",
          packingTareKg: "6",
          skipTareIds: [],
          packType: "box",
          bags: "",
        },
        [],
      ).netKg,
    ).toBeDefined();
  });

  test("prefills starting cones from ready, sent or ordered remaining", () => {
    expect(
      defaultConesForOrderRow({
        progress: makeProgress({
          goodCones: 95,
          readyCones: 75,
          deliveredCones: 20,
        }),
      }),
    ).toBe("75");
    expect(
      defaultConesForOrderRow({
        progress: makeProgress({
          counted: false,
          goodCones: 0,
          readyCones: null,
          sentCones: 100,
          deliveredCones: 0,
        }),
      }),
    ).toBe("100");
    expect(
      defaultConesForOrderRow({
        progress: makeProgress({
          hasReturn: false,
          goodCones: 0,
          readyCones: 0,
          orderedCones: 80,
          deliveredCones: 10,
        }),
      }),
    ).toBe("70");
  });

  test("marks partial-batch rows ready when yarn is back even with an open lot", () => {
    expect(
      isOrderRowReady({
        status: "open",
        progress: makeProgress({
          hasOpenLot: true,
          pendingCones: 100,
          goodCones: 80,
          readyCones: 80,
          deliveredCones: 0,
        }),
      }),
    ).toBe(true);
    expect(
      isOrderRowReady({
        status: "open",
        progress: makeProgress({
          hasOpenLot: true,
          pendingCones: 100,
          goodCones: 80,
          readyCones: 0,
          deliveredCones: 80,
        }),
      }),
    ).toBe(false);
    expect(
      isOrderRowReady({
        status: "completed",
        progress: makeProgress({ goodCones: 80, deliveredCones: 0 }),
      }),
    ).toBe(false);
  });
});
