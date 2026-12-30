import { describe, expect, test } from "bun:test";
import {
  computeOrderRowStage,
  orderRowNeeds,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import {
  emptyOrderRowProgress,
  groupRowsByJobWorker,
  orderRowHeadline,
  orderRowMetaFacts,
  orderRowPrimaryAction,
  orderRowSelectionSummary,
  orderRowStatusLine,
  orderRowSteps,
  orderSummarySteps,
  selectionConesLabel,
} from "../../src/main/ui/components/order-rows/order-row-helpers";
import {
  newChallanHref,
  readChallanHandoff,
} from "../../src/main/ui/lib/challan-handoff";
import type { OrderRecord } from "@kataria-syntex/shared/orders";

function progress(overrides: Partial<OrderRowProgress> = {}): OrderRowProgress {
  return {
    ...emptyOrderRowProgress(100, 200),
    ...overrides,
  };
}

function makeRow(overrides: Partial<OrderRowItem> = {}): OrderRowItem {
  const rowProgress = overrides.progress ?? progress();
  const status = overrides.status ?? "open";
  return {
    id: "line-1",
    orderId: "ord-1",
    orderNumber: 12,
    orderNo: "ORD-12",
    date: "2026-12-01",
    dueDate: "2026-12-20",
    partyId: "party-1",
    partyName: "Shah Textiles",
    deliveryLocationId: null,
    deliveryLocationAddress: null,
    position: 0,
    denier: "150/48",
    colorId: "col-red",
    colorName: "Red",
    jobWorkerId: "jw-1",
    jobWorkerName: "Surat Dye Works",
    status,
    stage: overrides.stage ?? computeOrderRowStage(status, rowProgress),
    needs: overrides.needs ?? orderRowNeeds(status, rowProgress),
    progress: rowProgress,
    ...overrides,
  };
}

describe("order row helpers (Section 9 needs)", () => {
  test("blank color stays blank and never reads Undyed", () => {
    expect(
      orderRowHeadline({ colorId: null, colorName: null, denier: "150/48" }),
    ).toBe("150/48");
    expect(
      orderRowHeadline({ colorId: "c1", colorName: "Red", denier: "150/48" }),
    ).toBe("Red · 150/48");
  });

  test("a 500-cone row sent in batches names every part and follows stage precedence", () => {
    const rowProgress = progress({
      orderedCones: 500,
      orderedKg: 1000,
      sentCones: 180,
      toSendCones: 320,
      toSendKg: 640,
      pendingCones: 100,
      goodCones: 80,
      readyCones: 80,
      deliveredCones: 0,
      hasOpenLot: true,
      hasReturn: true,
    });
    const batchRow = makeRow({ progress: rowProgress });
    expect(batchRow.needs).toEqual({
      toSend: true,
      atWorker: true,
      ready: true,
    });
    expect(batchRow.stage).toBe("ready");
    expect(orderRowStatusLine(batchRow)).toMatchObject({
      main: "80 ready, 100 with Surat Dye Works, 320 not sent",
    });
    expect(orderRowPrimaryAction(batchRow.stage).label).toBe(
      "Make delivery challan",
    );
  });

  test("status lines show rejectedOpenCones rather than total rejectedCones", () => {
    const row = makeRow({
      progress: progress({
        orderedCones: 100,
        sentCones: 100,
        toSendCones: 0,
        goodCones: 80,
        readyCones: 80,
        rejectedCones: 20,
        rejectedOpenCones: 5,
        hasReturn: true,
      }),
    });
    expect(orderRowStatusLine(row)).toMatchObject({
      main: "80 ready",
      rejected: "5 rejected",
    });
  });

  test("status lines cover uncounted returns, finished and cancelled", () => {
    expect(
      orderRowStatusLine(
        makeRow({
          progress: progress({
            orderedCones: 40,
            sentCones: 40,
            toSendCones: 0,
            readyCones: null,
            hasReturn: true,
            counted: false,
          }),
        }),
      ),
    ).toMatchObject({ main: "Returned, not counted" });
    expect(
      orderRowStatusLine(makeRow({ status: "completed", stage: "finished" })),
    ).toMatchObject({ main: "Finished" });
    expect(
      orderRowStatusLine(makeRow({ status: "cancelled", stage: "cancelled" })),
    ).toMatchObject({ main: "Cancelled" });
  });

  test("steps show cones when present and fall back to kg for kg-only rows", () => {
    const coneSteps = orderRowSteps(
      progress({ sentCones: 100, goodCones: 80, deliveredCones: 0 }),
    );
    expect(coneSteps.map((s) => [s.label, s.value, s.state])).toEqual([
      ["Ordered", "100", "full"],
      ["Sent", "100", "full"],
      ["Returned", "80", "part"],
      ["Delivered", "0", "empty"],
    ]);

    const kgSteps = orderRowSteps(
      progress({
        orderedCones: null,
        orderedKg: 50,
        sentCones: 0,
        sentKg: 50,
        toSendCones: null,
        toSendKg: 0,
        goodCones: 0,
        goodKg: 48,
        readyCones: 0,
        readyKg: 48,
        deliveredCones: 0,
        deliveredKg: 0,
      }),
    );
    expect(kgSteps.map((s) => [s.label, s.value, s.state])).toEqual([
      ["Ordered", "50 kg", "full"],
      ["Sent", "50 kg", "full"],
      ["Returned", "48 kg", "part"],
      ["Delivered", "0 kg", "empty"],
    ]);
  });

  test("multi-select disables invalid actions with plain reasons", () => {
    const mixedParties = [
      makeRow({ id: "l1", partyId: "p1", stage: "ready" }),
      makeRow({ id: "l2", partyId: "p2", stage: "ready" }),
    ];
    const multiPartySummary = orderRowSelectionSummary(mixedParties);
    expect(multiPartySummary.deliver.enabled).toBe(false);
    expect(multiPartySummary.deliver.reason).toBe(
      "Pick rows of one party only",
    );
    expect(multiPartySummary.markReturned.enabled).toBe(false);
    expect(multiPartySummary.markReturned.reason).toBe(
      "Pick only rows with yarn at a job worker",
    );
    expect(multiPartySummary.send.enabled).toBe(true);

    const partlyReturnedWithOpenLot = [
      makeRow({
        id: "l3",
        progress: progress({
          orderedCones: 200,
          sentCones: 200,
          toSendCones: 0,
          goodCones: 80,
          readyCones: 80,
          pendingCones: 120,
          hasReturn: true,
          hasOpenLot: true,
        }),
      }),
    ];
    expect(
      orderRowSelectionSummary(partlyReturnedWithOpenLot).markReturned.enabled,
    ).toBe(true);

    const withCancelled = [makeRow({ id: "l1", status: "cancelled" })];
    const cancelledSummary = orderRowSelectionSummary(withCancelled);
    expect(cancelledSummary.send.enabled).toBe(false);
    expect(cancelledSummary.deliver.enabled).toBe(false);
    expect(selectionConesLabel(cancelledSummary)).toBe("1 row · 100 cones");
  });

  test("groups ticked rows by job worker and encodes handoff URLs", () => {
    const { missingWorker, groups } = groupRowsByJobWorker([
      makeRow({ id: "l1", jobWorkerId: "jw-1", jobWorkerName: "Surat" }),
      makeRow({ id: "l2", jobWorkerId: "jw-2", jobWorkerName: "In-House" }),
      makeRow({ id: "l3", jobWorkerId: null, jobWorkerName: null }),
    ]);
    expect(missingWorker).toHaveLength(1);
    expect(groups).toHaveLength(2);
    const send = newChallanHref("job_work", { rowIds: ["l1", "l2"] });
    expect(send).toBe("/challans?task=new&type=job_work&rows=l1%2Cl2");
    expect(
      readChallanHandoff(new URL(send, "https://x.test").searchParams),
    ).toEqual({ use: "job_work", rowIds: ["l1", "l2"], redye: [] });
    const redye = newChallanHref("job_work", {
      redye: [{ lotId: "a", cones: 5 }],
    });
    expect(
      readChallanHandoff(new URL(redye, "https://x.test").searchParams),
    ).toEqual({
      use: "job_work",
      rowIds: [],
      redye: [{ lotId: "a", cones: 5 }],
    });
    expect(readChallanHandoff(new URLSearchParams("task=new"))).toBeNull();
  });

  test("ordered shows its unit when kg-ordered with cone sends and never prints vague more to send", () => {
    const mixedUnitRow = makeRow({
      progress: progress({
        orderedCones: null,
        orderedKg: 100,
        sentCones: 60,
        sentKg: 0,
        toSendCones: null,
        toSendKg: 100,
        pendingCones: 60,
        goodCones: 0,
        readyCones: 0,
        deliveredCones: 0,
        hasOpenLot: true,
      }),
    });
    expect(
      orderRowSteps(mixedUnitRow.progress).map((s) => [s.label, s.value]),
    ).toEqual([
      ["Ordered", "100 kg"],
      ["Sent", "60"],
      ["Returned", "0"],
      ["Delivered", "0"],
    ]);
    // Cannot compare kg ordered vs cones sent, so stays silent instead of "more to send".
    expect(orderRowStatusLine(mixedUnitRow)).toMatchObject({
      main: "60 with Surat Dye Works",
    });

    const kgWithConesAndKgSent = makeRow({
      progress: progress({
        orderedCones: null,
        orderedKg: 100,
        sentCones: 60,
        sentKg: 60,
        toSendCones: null,
        toSendKg: 40,
        pendingCones: 60,
        pendingKg: 60,
        hasOpenLot: true,
      }),
    });
    expect(orderRowStatusLine(kgWithConesAndKgSent)).toMatchObject({
      main: "60 with Surat Dye Works, 40 kg not sent",
    });

    const kgPartialRow = makeRow({
      progress: progress({
        orderedCones: null,
        orderedKg: 100,
        sentCones: 0,
        sentKg: 60,
        toSendCones: null,
        toSendKg: 40,
        pendingKg: 60,
        hasOpenLot: true,
      }),
    });
    expect(orderRowStatusLine(kgPartialRow)).toMatchObject({
      main: "60 kg with Surat Dye Works, 40 kg not sent",
    });

    // When both cones and kg are known, cones lead and kg sits quietly in sub.
    const dualSteps = orderRowSteps(
      progress({
        orderedCones: 100,
        orderedKg: 200,
        sentCones: 80,
        sentKg: 160,
      }),
    );
    expect(dualSteps[0]).toMatchObject({ value: "100", sub: "200 kg" });
    expect(dualSteps[1]).toMatchObject({ value: "80", sub: "160 kg" });
  });

  test("meta facts omit missing worker and due date", () => {
    expect(
      orderRowMetaFacts({
        orderNo: "ORD-4",
        partyName: "Shah Textiles",
        dueDate: null,
        jobWorkerName: null,
      }),
    ).toEqual({
      orderAndParty: "Shah Textiles · ORD-4",
      dueLabel: null,
      workerLabel: null,
    });
  });

  test("orderSummarySteps sums non-cancelled order rows", () => {
    const order: OrderRecord = {
      id: "ord-1",
      companyId: "test-company",
      number: 1,
      partyId: "party-1",
      partyName: "Shah Textiles",
      date: "2026-12-01",
      dueDate: null,
      deliveryLocationId: null,
      deliveryLocationAddress: null,
      notes: null,
      status: "open",
      statusReason: null,
      statusChangedAt: null,
      revision: 1,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      lines: [
        {
          id: "l1",
          position: 0,
          denier: "150/48",
          colorId: null,
          colorName: null,
          jobWorkerId: null,
          jobWorkerName: null,
          targetKg: 100,
          targetCones: 50,
          status: "open",
          statusReason: null,
          statusChangedAt: null,
          finishedBy: null,
        },
        {
          id: "l2",
          position: 1,
          denier: "75/36",
          colorId: null,
          colorName: null,
          jobWorkerId: null,
          jobWorkerName: null,
          targetKg: 80,
          targetCones: 40,
          status: "cancelled",
          statusReason: null,
          statusChangedAt: null,
          finishedBy: null,
        },
      ],
      progress: {
        orderedKg: 100,
        orderedCones: 50,
        sentKg: 60,
        sentCones: 30,
        receivedKg: 40,
        receivedCones: 20,
        dispatchedKg: 0,
        dispatchedCones: 0,
      },
    };
    const steps = orderSummarySteps(order);
    expect(steps.map((s) => [s.label, s.value, s.sub, s.state])).toEqual([
      ["Ordered", "50", "100 kg", "full"],
      ["Sent", "30", "60 kg", "part"],
      ["Returned", "20", "40 kg", "part"],
      ["Delivered", "0", undefined, "empty"],
    ]);
  });
});
