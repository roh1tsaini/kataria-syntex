import { describe, expect, test } from "bun:test";
import {
  computeOrderRowStage,
  orderRowNeeds,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import type { OrderRowItem } from "@kataria-syntex/shared/job-work-flow";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import {
  boardColumnQty,
  emptyOrderRowProgress,
  groupRowsByJobWorker,
  orderItemsShort,
  orderRowHeadline,
  orderRowMetaFacts,
  orderRowPrimaryAction,
  orderRowSelectionSummary,
  orderRowStatusLine,
  orderTotalOrdered,
} from "../../src/main/ui/components/order-board/order-row-helpers";
import {
  newChallanHref,
  readChallanHandoff,
} from "../../src/main/ui/lib/challan-handoff";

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

describe("order board helpers", () => {
  test("blank color stays blank and never reads Undyed", () => {
    expect(
      orderRowHeadline({ colorId: null, colorName: null, denier: "150/48" }),
    ).toBe("150/48");
    expect(
      orderRowHeadline({ colorId: "c1", colorName: "Red", denier: "150/48" }),
    ).toBe("Red · 150/48");
  });

  test("boardColumnQty returns only the quantity for that column plus open rejects", () => {
    const partSent = progress({
      orderedCones: 100,
      orderedKg: 200,
      sentCones: 60,
      sentKg: 120,
      toSendCones: 40,
      toSendKg: 80,
      pendingCones: 30,
      pendingKg: 60,
      goodCones: 30,
      goodKg: 60,
      readyCones: 30,
      readyKg: 60,
      rejectedOpenCones: 4,
      hasOpenLot: true,
      hasReturn: true,
    });
    expect(boardColumnQty("to_send", partSent)).toMatchObject({
      primary: "40 cones",
      secondary: "80 kg",
      rejected: "4 rejected",
      muted: false,
    });
    expect(boardColumnQty("at_worker", partSent)).toMatchObject({
      primary: "30 cones",
      secondary: "60 kg",
      rejected: "4 rejected",
      muted: false,
    });
    expect(boardColumnQty("ready", partSent)).toMatchObject({
      primary: "30 cones",
      secondary: "60 kg",
      rejected: "4 rejected",
      muted: false,
    });
  });

  test("boardColumnQty falls back to kg and handles uncounted returns", () => {
    expect(
      boardColumnQty(
        "to_send",
        progress({
          orderedCones: null,
          orderedKg: 50,
          toSendCones: null,
          toSendKg: 50,
        }),
      ),
    ).toMatchObject({ primary: "50 kg", secondary: null, muted: false });

    expect(
      boardColumnQty(
        "ready",
        progress({
          orderedCones: 40,
          sentCones: 40,
          toSendCones: 0,
          readyCones: null,
          readyKg: null,
          hasReturn: true,
          counted: false,
        }),
      ),
    ).toMatchObject({
      primary: "Returned, not counted",
      muted: true,
      tone: "warning",
    });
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

  test("orderItemsShort and orderTotalOrdered summarize orders without progress", () => {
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
          denier: "20/1",
          colorId: "c-1",
          colorName: "Navy Blue",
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
          denier: "30/1",
          colorId: null,
          colorName: null,
          jobWorkerId: null,
          jobWorkerName: null,
          targetKg: 40,
          targetCones: 20,
          status: "open",
          statusReason: null,
          statusChangedAt: null,
          finishedBy: null,
        },
        {
          id: "l3",
          position: 2,
          denier: "40/1",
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
    };
    expect(orderItemsShort(order)).toBe("Navy Blue · 20/1, +1 more");
    expect(orderTotalOrdered(order)).toEqual({
      primary: "70",
      secondary: "140 kg",
      muted: false,
    });
  });
});
