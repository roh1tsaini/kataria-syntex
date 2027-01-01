import { describe, expect, test } from "bun:test";
import { jobWorkLotsQuerySchema } from "./job-work-flow";
import {
  computeAvailableRejects,
  computeLotState,
  computeLotTotals,
  computeOrderRowProgress,
  computeOrderRowStage,
  computeReturnOutcome,
  computeWeightDiffKg,
  lotsFromOrderRows,
  orderRowNeeds,
  recalculateLotAfterReturnChange,
  splitLotAmongAllocations,
  suggestFinished,
  type OrderRowProgress,
} from "./flow-core";

describe("flow-core lot math", () => {
  test("lot totals keep unknown cones or weights as null", () => {
    expect(
      computeLotTotals(
        [
          {
            cones: "30",
            grossKg: "",
            packingTareKg: "",
            skipTareIds: [],
          },
        ],
        [],
      ),
    ).toEqual({ sentCones: 30, sentKg: null });
    expect(
      computeLotTotals(
        [
          {
            cones: "",
            grossKg: "55",
            packingTareKg: "5",
            skipTareIds: [],
          },
        ],
        [],
      ),
    ).toEqual({ sentCones: null, sentKg: 50 });
    expect(
      computeLotTotals(
        [
          {
            cones: "20",
            grossKg: "22",
            packingTareKg: "2",
            skipTareIds: [],
          },
          {
            cones: "30",
            grossKg: "33.5",
            packingTareKg: "3.5",
            skipTareIds: [],
          },
        ],
        [],
      ),
    ).toEqual({ sentCones: 50, sentKg: 50 });
  });

  test("lot state covers out, partial, uncounted, over-return and rejects", () => {
    const out = computeLotState(
      {
        sentCones: 100,
        sentKg: 100,
        closedAt: null,
        lostCones: 0,
        lostKg: 0,
        rejectsRemovedCones: 0,
      },
      [],
      0,
    );
    expect(out.state).toBe("out");
    expect(out.counted).toBe(true);
    expect(out.pendingCones).toBe(100);
    expect(out.returnedCones).toBeNull();
    expect(out.weightDiffKg).toBeNull();

    const partial = computeLotState(
      {
        sentCones: 100,
        sentKg: 100,
        closedAt: null,
        lostCones: 0,
        lostKg: 0,
        rejectsRemovedCones: 2,
      },
      [{ cones: 60, kg: 59, rejectedCones: 10, rejectedKg: 9.5 }],
      3,
    );
    expect(partial.state).toBe("partial");
    expect(partial.counted).toBe(true);
    expect(partial.goodCones).toBe(50);
    expect(partial.pendingCones).toBe(40);
    expect(partial.availableRejectsCones).toBe(5);
    expect(partial.weightDiffKg).toBe(41);

    const uncounted = computeLotState(
      {
        sentCones: 100,
        sentKg: 100,
        closedAt: "2026-12-26T00:00:00.000Z",
        lostCones: 0,
        lostKg: 0,
        rejectsRemovedCones: 0,
      },
      [{ cones: null, kg: null, rejectedCones: 4, rejectedKg: 0 }],
      0,
    );
    expect(uncounted.state).toBe("returned");
    expect(uncounted.counted).toBe(false);
    expect(uncounted.pendingCones).toBe(0);
    expect(uncounted.goodCones).toBeNull();
    expect(uncounted.availableRejectsCones).toBe(4);

    const overReturn = computeLotState(
      {
        sentCones: 50,
        sentKg: 50,
        closedAt: "2026-12-26T00:00:00.000Z",
        lostCones: 0,
        lostKg: 0,
        rejectsRemovedCones: 0,
      },
      [{ cones: 54, kg: 53.2, rejectedCones: 0, rejectedKg: 0 }],
      0,
    );
    expect(overReturn.returnedCones).toBe(54);
    expect(overReturn.goodCones).toBe(54);
    expect(overReturn.pendingCones).toBe(0);
    expect(overReturn.weightDiffKg).toBe(-3.2);
  });

  test("return outcome supports pending, lost, close, uncounted and kg-only", () => {
    const baseLot = {
      sentCones: 100,
      sentKg: 100,
      lostCones: 0,
      lostKg: 0,
      rejectsRemovedCones: 0,
    };
    const now = "2026-12-26T10:00:00.000Z";
    expect(
      computeReturnOutcome(
        baseLot,
        [],
        { cones: null, kg: null, rest: "pending" },
        now,
      ),
    ).toEqual({ closedAt: now, lostCones: 0, lostKg: 0 });
    expect(
      computeReturnOutcome(
        baseLot,
        [],
        { cones: 60, kg: 58, rest: "pending" },
        now,
      ),
    ).toEqual({ closedAt: null, lostCones: 0, lostKg: 0 });
    expect(
      computeReturnOutcome(
        baseLot,
        [],
        { cones: 60, kg: 58, rest: "lost" },
        now,
      ),
    ).toEqual({ closedAt: now, lostCones: 40, lostKg: 42 });
    expect(
      computeReturnOutcome(
        baseLot,
        [],
        { cones: 60, kg: 58, rest: "close" },
        now,
      ),
    ).toEqual({ closedAt: now, lostCones: 0, lostKg: 0 });
    expect(
      computeReturnOutcome(
        baseLot,
        [],
        { cones: 105, kg: 104, rest: "pending" },
        now,
      ),
    ).toEqual({ closedAt: now, lostCones: 0, lostKg: 0 });

    const kgLot = {
      sentCones: null,
      sentKg: 50,
      lostCones: 0,
      lostKg: 0,
      rejectsRemovedCones: 0,
    };
    expect(
      computeReturnOutcome(
        kgLot,
        [],
        { cones: null, kg: 30, rest: "lost" },
        now,
      ),
    ).toEqual({ closedAt: now, lostCones: 0, lostKg: 20 });
  });

  test("recalculateLotAfterReturnChange preserves open/closed state unless rest is supplied", () => {
    const now = "2026-12-26T12:00:00.000Z";
    const closedLot = {
      sentCones: 100,
      sentKg: 100,
      closedAt: now,
      lostCones: 0,
      lostKg: 0,
    };
    const openLot = { ...closedLot, closedAt: null };
    const partialRet = [{ cones: 70, kg: 70, rejectedCones: 0, rejectedKg: 0 }];

    // Deleting the last return always reopens.
    expect(recalculateLotAfterReturnChange(closedLot, [], now)).toEqual({
      closedAt: null,
      lostCones: 0,
      lostKg: 0,
    });
    // Editing note/date on a lot closed with rest: "close" MUST keep it closed.
    expect(recalculateLotAfterReturnChange(closedLot, partialRet, now)).toEqual(
      {
        closedAt: now,
        lostCones: 0,
        lostKg: 0,
      },
    );
    // Editing a lot reopened by hand MUST keep it open (even if full qty returned).
    expect(
      recalculateLotAfterReturnChange(
        openLot,
        [{ cones: 100, kg: 100, rejectedCones: 0, rejectedKg: 0 }],
        now,
      ),
    ).toEqual({ closedAt: null, lostCones: 0, lostKg: 0 });
    // Editing a lot closed with lost recalculates lost count and stays closed.
    expect(
      recalculateLotAfterReturnChange(
        { ...closedLot, lostCones: 20 },
        partialRet,
        now,
      ),
    ).toEqual({ closedAt: now, lostCones: 30, lostKg: 30 });
    // Explicit rest overrides open/closed state.
    expect(
      recalculateLotAfterReturnChange(closedLot, partialRet, now, "pending"),
    ).toEqual({ closedAt: null, lostCones: 0, lostKg: 0 });
    expect(
      recalculateLotAfterReturnChange(openLot, partialRet, now, "close"),
    ).toEqual({ closedAt: now, lostCones: 0, lostKg: 0 });
    expect(
      recalculateLotAfterReturnChange(openLot, partialRet, now, "lost"),
    ).toEqual({ closedAt: now, lostCones: 30, lostKg: 30 });
  });

  test("available rejects never go below zero and weight diff respects nulls", () => {
    expect(computeAvailableRejects(10, 6, 2)).toBe(2);
    expect(computeAvailableRejects(5, 4, 4)).toBe(0);
    expect(computeWeightDiffKg(null, 10)).toBeNull();
    expect(computeWeightDiffKg(10, null)).toBeNull();
    expect(computeWeightDiffKg(10.5, 9.25)).toBe(1.25);
  });
});

describe("flow-core allocations, progress, stage and suggestions", () => {
  test("splitLotAmongAllocations uses largest remainder and falls back to equal", () => {
    expect(
      splitLotAmongAllocations(
        10,
        [{ cones: 1 }, { cones: 1 }, { cones: 1 }],
        "int",
      ),
    ).toEqual([4, 3, 3]);
    expect(
      splitLotAmongAllocations(
        10,
        [{ cones: 50 }, { cones: 30 }, { cones: 20 }],
        "int",
      ),
    ).toEqual([5, 3, 2]);
    expect(
      splitLotAmongAllocations(10, [{ cones: null }, { cones: 50 }], "int"),
    ).toEqual([5, 5]);
    expect(
      splitLotAmongAllocations(
        1,
        [{ cones: 1 }, { cones: 1 }, { cones: 1 }],
        "kg",
      ),
    ).toEqual([0.334, 0.333, 0.333]);
  });

  test("order row progress excludes re-dye lots from sent but includes them in good and pending", () => {
    const progress = computeOrderRowProgress("o1", {
      orderedCones: 100,
      orderedKg: 100,
      status: "open",
      lots: [
        {
          id: "lot-1",
          sentCones: 100,
          sentKg: 100,
          isRedye: false,
          closedAt: "2026-12-26T00:00:00.000Z",
          lostCones: 0,
          lostKg: 0,
          rejectsRemovedCones: 0,
          returns: [{ cones: 100, kg: 98, rejectedCones: 10, rejectedKg: 10 }],
          allocations: [
            { orderId: "o1", cones: 60 },
            { orderId: "o2", cones: 40 },
          ],
        },
        {
          id: "lot-2",
          sentCones: 10,
          sentKg: 10,
          isRedye: true,
          closedAt: null,
          lostCones: 0,
          lostKg: 0,
          rejectsRemovedCones: 0,
          returns: [],
          allocations: [
            { orderId: "o1", cones: 6 },
            { orderId: "o2", cones: 4 },
          ],
        },
      ],
      deliveries: [{ cones: 54, netKg: 52.8 }],
    });
    expect(progress.sentCones).toBe(60);
    expect(progress.sentKg).toBe(60);
    expect(progress.goodCones).toBe(54);
    expect(progress.rejectedCones).toBe(6);
    expect(progress.rejectedOpenCones).toBe(6);
    expect(progress.pendingCones).toBe(6);
    expect(progress.deliveredCones).toBe(54);
    expect(progress.toSendCones).toBe(40);
    expect(progress.readyCones).toBe(0);
    expect(progress.hasOpenLot).toBe(true);
    expect(orderRowNeeds("open", progress)).toEqual({
      toSend: true,
      atWorker: true,
      ready: false,
    });
    expect(computeOrderRowStage("open", progress)).toBe("at_worker");
  });

  test("mixed row shows all three needs at once and rejectedOpenCones drops after re-dye", () => {
    const mixed = computeOrderRowProgress("o1", {
      orderedCones: 500,
      orderedKg: 500,
      status: "open",
      lots: [
        {
          id: "lot-returned",
          sentCones: 80,
          sentKg: 80,
          isRedye: false,
          closedAt: "2026-12-26T00:00:00.000Z",
          lostCones: 0,
          lostKg: 0,
          rejectsRemovedCones: 0,
          redyedFromCones: 6,
          returns: [{ cones: 80, kg: 79, rejectedCones: 10, rejectedKg: 9 }],
          allocations: [{ orderId: "o1", cones: 80 }],
        },
        {
          id: "lot-out",
          sentCones: 100,
          sentKg: 100,
          isRedye: false,
          closedAt: null,
          lostCones: 0,
          lostKg: 0,
          rejectsRemovedCones: 0,
          returns: [],
          allocations: [{ orderId: "o1", cones: 100 }],
        },
      ],
      deliveries: [],
    });
    expect(mixed.toSendCones).toBe(320);
    expect(mixed.readyCones).toBe(70);
    expect(mixed.rejectedCones).toBe(10);
    expect(mixed.rejectedOpenCones).toBe(4);
    expect(orderRowNeeds("open", mixed)).toEqual({
      toSend: true,
      atWorker: true,
      ready: true,
    });
    expect(computeOrderRowStage("open", mixed)).toBe("ready");

    // Direct delivery without job work reduces toSendCones.
    const direct = computeOrderRowProgress("line-direct", {
      orderedCones: 100,
      orderedKg: null,
      status: "open",
      lots: [],
      deliveries: [{ cones: 100, netKg: 95 }],
    });
    expect(direct.toSendCones).toBe(0);
    expect(orderRowNeeds("open", direct)).toEqual({
      toSend: false,
      atWorker: false,
      ready: false,
    });

    // Uncounted return with delivered below sent keeps readyCones null and ready true.
    const uncounted = computeOrderRowProgress("o1", {
      orderedCones: 100,
      orderedKg: null,
      status: "open",
      lots: [
        {
          id: "lot-u",
          sentCones: 100,
          sentKg: null,
          isRedye: false,
          closedAt: "2026-12-26T00:00:00.000Z",
          lostCones: 0,
          lostKg: 0,
          rejectsRemovedCones: 0,
          returns: [{ cones: null, kg: null, rejectedCones: 0, rejectedKg: 0 }],
          allocations: [{ orderId: "o1", cones: 100 }],
        },
      ],
      deliveries: [{ cones: 40, netKg: 40 }],
    });
    expect(uncounted.readyCones).toBeNull();
    expect(orderRowNeeds("open", uncounted).ready).toBe(true);
    expect(computeOrderRowStage("open", uncounted)).toBe("ready");
  });

  test("computeOrderRowStage follows Section 9 precedence (cancelled > finished > ready > at_worker > not_sent)", () => {
    const empty: OrderRowProgress = {
      orderedCones: 100,
      orderedKg: null,
      sentCones: 0,
      sentKg: 0,
      toSendCones: 100,
      toSendKg: null,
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
    expect(
      computeOrderRowStage("cancelled", {
        ...empty,
        hasOpenLot: true,
        readyCones: 10,
      }),
    ).toBe("cancelled");
    expect(
      computeOrderRowStage("completed", {
        ...empty,
        hasOpenLot: true,
        readyCones: 10,
      }),
    ).toBe("finished");
    expect(
      computeOrderRowStage("open", {
        ...empty,
        hasOpenLot: true,
        readyCones: 10,
      }),
    ).toBe("ready");
    expect(computeOrderRowStage("open", { ...empty, hasOpenLot: true })).toBe(
      "at_worker",
    );
    expect(computeOrderRowStage("open", empty)).toBe("not_sent");
  });

  test("suggestFinished follows contract Section 4 rules", () => {
    const base: OrderRowProgress = {
      orderedCones: 100,
      orderedKg: null,
      sentCones: 100,
      sentKg: 0,
      toSendCones: 0,
      toSendKg: null,
      pendingCones: 0,
      pendingKg: 0,
      goodCones: 92,
      goodKg: 0,
      readyCones: 0,
      readyKg: 0,
      rejectedCones: 8,
      rejectedOpenCones: 8,
      lostCones: 0,
      lostKg: 0,
      deliveredCones: 92,
      deliveredKg: 0,
      counted: true,
      hasReturn: true,
      hasOpenLot: false,
    };
    expect(suggestFinished({ ...base, hasOpenLot: true })).toBe("keep");
    expect(
      suggestFinished({ ...base, deliveredCones: 100, goodCones: 0 }),
    ).toBe("finish");
    expect(suggestFinished(base)).toBe("finish");
    expect(
      suggestFinished({
        ...base,
        counted: false,
        goodCones: 0,
        deliveredCones: 85,
      }),
    ).toBe("ask");
    expect(
      suggestFinished({
        ...base,
        counted: true,
        goodCones: 98,
        deliveredCones: 85,
      }),
    ).toBe("keep");
  });

  test("an order without a quantity is never taken as finished by itself", () => {
    const progress = (
      over: Partial<Parameters<typeof computeOrderRowProgress>[1]> = {},
    ) =>
      computeOrderRowProgress("o1", {
        orderedCones: null,
        orderedKg: null,
        status: "open",
        lots: [],
        deliveries: [],
        ...over,
      });
    const fresh = progress();
    expect(fresh.toSendCones).toBeNull();
    expect(fresh.toSendKg).toBeNull();
    expect(orderRowNeeds("open", fresh).toSend).toBe(true);
    expect(suggestFinished(fresh)).toBe("keep");
    const delivered = progress({ deliveries: [{ cones: 40, netKg: 80 }] });
    expect(suggestFinished(delivered)).toBe("keep");
    // Everything that came back went out: the app asks, a person decides.
    const returned = {
      ...delivered,
      sentCones: 40,
      goodCones: 40,
      hasReturn: true,
    };
    expect(suggestFinished(returned)).toBe("ask");
    expect(
      suggestFinished({
        ...returned,
        sentCones: 0,
        goodCones: 0,
        sentKg: 80,
        goodKg: 80,
      }),
    ).toBe("ask");
    expect(suggestFinished({ ...returned, orderedCones: 50 })).toBe("finish");
  });

  test("lotsFromOrderRows groups by denier, color and worker with blank color kept empty", () => {
    const grouped = lotsFromOrderRows([
      {
        orderId: "o1",
        orderNo: "ORD-1",
        partyName: "Shah",
        denier: "150/48",
        colorId: "c-red",
        colorLabel: "Red",
        jobWorkerId: "w1",
        targetCones: 60,
        targetKg: 60,
      },
      {
        orderId: "o2",
        orderNo: "ORD-2",
        partyName: "Om",
        denier: "  150/48 ",
        colorId: "c-red",
        colorLabel: "Red",
        jobWorkerId: "w1",
        targetCones: 40,
        targetKg: 40,
      },
      {
        orderId: "o3",
        orderNo: "ORD-3",
        partyName: "Om",
        denier: "150/48",
        colorId: null,
        colorLabel: "Ignored",
        jobWorkerId: "w1",
        targetCones: 25,
        targetKg: null,
      },
    ]);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]?.totalCones).toBe(100);
    expect(grouped[0]?.totalKg).toBe(100);
    expect(grouped[0]?.allocations).toHaveLength(2);
    expect(grouped[1]?.colorId).toBeNull();
    expect(grouped[1]?.colorLabel).toBe("");
    expect(grouped[1]?.totalCones).toBe(25);
    expect(grouped[1]?.totalKg).toBeNull();
  });
});

describe("job work lots date range", () => {
  test("takes two optional days and refuses a day that does not exist", () => {
    const query = { company: "firm", first: "2026-04-01", last: "2026-04-30" };
    expect(jobWorkLotsQuerySchema.parse(query)).toMatchObject(query);
    for (const bad of [{ first: "2026-13-01" }, { last: "30/04/2026" }])
      expect(
        jobWorkLotsQuerySchema.safeParse({ company: "firm", ...bad }).success,
      ).toBe(false);
  });
});
