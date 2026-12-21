import { Hono } from "hono";
import {
  analysisQuerySchema,
  type AnalysisAlertRow,
  type AnalysisResponse,
  type JobWorkerBalanceRow,
  type OrderFlowRow,
  type PackingGodownRow,
} from "@kataria-syntex/shared/analysis";
import {
  challanRowWeights,
  packingBoxWeights,
  packingTotals,
  roundKg3,
} from "@kataria-syntex/shared";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";
import { registerWords } from "../../src/server/lib/register-read.ts";
import type { createDemoRecords } from "./content/records.ts";
import {
  allocateReceiveCredits,
  jobWorkSendProgress,
  type demoOperationRegisters,
} from "./operation-registers.ts";
import type { demoOrdersApi } from "./orders.ts";

type Data = ReturnType<typeof createDemoRecords>;

function wordsMatch(text: string, words: string[]) {
  if (!words.length) return true;
  const haystack = text.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Company-day ISO date, so "today" follows the Indian business day. */
function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

export function demoAnalysisApi({
  data,
  operations,
  orders,
  allMasters = () => data.masters,
}: {
  data: Data;
  operations: ReturnType<typeof demoOperationRegisters>;
  orders: ReturnType<typeof demoOrdersApi>;
  allMasters?: () => ReturnType<typeof createDemoRecords>["masters"];
}) {
  const app = new Hono();

  app.get("/", (c) => {
    const parsed = analysisQuerySchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const criteria = parsed.data;
    const company = criteria.company;
    if (!data.companies.some((row) => row.id === company)) {
      return c.json({ error: "not_found" }, 404);
    }
    const tab = criteria.tab ?? "job_worker";
    const words = registerWords(criteria.q);
    const inRange = (date: string) =>
      (!criteria.first || date >= criteria.first) &&
      (!criteria.last || date <= criteria.last);
    const today = todayIst();
    const alertDays = new Map<string, number>();
    for (const master of allMasters()) {
      if (master.kind === "party" && master.jobWorker?.alertDays != null) {
        alertDays.set(master.id, master.jobWorker.alertDays);
      }
    }

    const sends = operations
      .listActiveRecords("job_work_send", company)
      .filter(
        (row) =>
          inRange(row.date) &&
          (!criteria.jobWorker || row.jobWorkerId === criteria.jobWorker) &&
          wordsMatch(
            [row.sendNo, row.jobWorkerName, row.orderNo, row.remarks].join(" "),
            words,
          ),
      );
    const receives = operations
      .listActiveRecords("job_work_receive", company)
      .filter(
        (row) =>
          inRange(row.date) &&
          (!criteria.jobWorker || row.jobWorkerId === criteria.jobWorker) &&
          wordsMatch(
            [
              row.receiveNo,
              row.jobWorkerName,
              row.workerChallanNo,
              row.orderNo,
              row.remarks,
            ].join(" "),
            words,
          ),
      );
    const packings = operations
      .listActiveRecords("packing", company)
      .filter(
        (row) =>
          inRange(row.date) &&
          wordsMatch(
            [
              row.lotNo,
              row.denier,
              row.colorLabel,
              row.customerName,
              row.orderNo,
              row.sourceReceiveNo,
            ].join(" "),
            words,
          ),
      );
    const challans = operations
      .listActiveRecords("challan", company)
      .filter((row) => row.challanType === "delivery")
      .filter(
        (row) =>
          inRange(row.date) &&
          wordsMatch(
            [row.challanNo, row.partyName, row.orderNo, row.customHeading].join(
              " ",
            ),
            words,
          ),
      );

    // The same FIFO receive split the registers and the server use, computed
    // over the filtered sets so a shared receive is never counted whole twice.
    const credits = allocateReceiveCredits(sends, receives);
    const progressOf = (send: (typeof sends)[number]) =>
      jobWorkSendProgress(send, credits.get(send.id));

    // Balances feed the job_worker tab and the loss alerts on every tab, so
    // they are computed whatever tab was asked for.
    const balances: JobWorkerBalanceRow[] = [];
    {
      type Group = {
        jobWorkerId: string;
        jobWorkerName: string;
        lotNo: string;
        denier: string;
        colorId: string | null;
        colorLabel: string;
        sentCones: number;
        sentKg: number;
        receivedCones: number;
        receivedKg: number;
        rejectKg: number;
        rejectCones: number;
        oldestSend: string | null;
      };
      const groups = new Map<string, Group>();
      const groupOf = (row: {
        jobWorkerId: string;
        jobWorkerName: string;
        lotNo: string;
        denier: string;
        colorId: string | null;
        colorLabel: string;
      }) => {
        const key = `${row.jobWorkerId}|${row.lotNo}|${row.denier}|${row.colorId ?? ""}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            jobWorkerId: row.jobWorkerId,
            jobWorkerName: row.jobWorkerName,
            lotNo: row.lotNo,
            denier: row.denier,
            colorId: row.colorId,
            colorLabel: row.colorLabel,
            sentCones: 0,
            sentKg: 0,
            receivedCones: 0,
            receivedKg: 0,
            rejectKg: 0,
            rejectCones: 0,
            oldestSend: null,
          };
          groups.set(key, group);
        }
        return group;
      };
      for (const send of sends) {
        // Only a send still awaiting receipt ages the bucket.
        const progress = progressOf(send);
        const stillPending =
          !send.closedManually &&
          progress.pendingStatus !== "completed" &&
          progress.pendingKg > 0;
        for (const row of send.rows) {
          const group = groupOf({
            jobWorkerId: send.jobWorkerId,
            jobWorkerName: send.jobWorkerName,
            lotNo: row.lotNo,
            denier: row.denier,
            colorId: row.colorId,
            colorLabel: row.colorLabel,
          });
          group.sentCones += Math.round(Number(row.cones) || 0);
          group.sentKg += challanRowWeights(row).netKg;
          if (stillPending) {
            if (!group.oldestSend || send.date < group.oldestSend)
              group.oldestSend = send.date;
          }
        }
      }
      for (const receive of receives) {
        for (const row of receive.rows) {
          const group = groupOf({
            jobWorkerId: receive.jobWorkerId,
            jobWorkerName: receive.jobWorkerName,
            lotNo: row.lotNo,
            denier: row.denier,
            colorId: row.colorId,
            colorLabel: row.colorLabel,
          });
          const net = packingBoxWeights(
            row,
            receive.tubeGrams,
            receive.boxGrams,
          ).netKg;
          const cones = Math.round(Number(row.cones) || 0);
          if (row.isReject) {
            group.rejectKg += net;
            group.rejectCones += cones;
          } else {
            group.receivedKg += net;
            group.receivedCones += cones;
          }
        }
      }
      for (const group of groups.values()) {
        const sentKg = roundKg3(group.sentKg);
        const receivedKg = roundKg3(group.receivedKg);
        const rejectKg = roundKg3(group.rejectKg);
        const lossGainKg = roundKg3(receivedKg - sentKg);
        balances.push({
          jobWorkerId: group.jobWorkerId,
          jobWorkerName: group.jobWorkerName,
          lotNo: group.lotNo,
          denier: group.denier,
          colorId: group.colorId,
          colorLabel: group.colorLabel,
          sentCones: group.sentCones,
          receivedCones: group.receivedCones,
          pendingCones: Math.max(
            0,
            group.sentCones - group.receivedCones - group.rejectCones,
          ),
          sentKg,
          receivedKg,
          pendingKg: roundKg3(Math.max(0, sentKg - (receivedKg + rejectKg))),
          daysPending: group.oldestSend
            ? daysBetween(group.oldestSend, today)
            : 0,
          lossGainKg,
          lossGainPercent: sentKg ? roundKg3((lossGainKg / sentKg) * 100) : 0,
          rejectKg,
          rejectCones: group.rejectCones,
        });
      }
      balances.sort(
        (a, b) =>
          a.jobWorkerName.localeCompare(b.jobWorkerName) ||
          a.lotNo.localeCompare(b.lotNo) ||
          a.denier.localeCompare(b.denier) ||
          a.colorLabel.localeCompare(b.colorLabel),
      );
    }

    const orderFlowRows: OrderFlowRow[] = [];
    if (tab === "order_flow") {
      for (const order of orders.listActiveOrders(company)) {
        if (!inRange(order.date)) continue;
        if (
          !wordsMatch(
            [
              formatOrderNumber(order.number),
              order.partyName,
              order.status,
              ...order.lines.map((line) => line.denier),
              ...order.lines.map((line) => line.colorName ?? ""),
            ].join(" "),
            words,
          )
        )
          continue;
        const progress = orders.orderProgress(order);
        orderFlowRows.push({
          orderId: order.id,
          orderNumber: order.number,
          date: order.date,
          partyName: order.partyName,
          status: order.status,
          orderedKg: progress.orderedKg,
          orderedCones: progress.orderedCones,
          sentKg: progress.sentKg,
          sentCones: progress.sentCones,
          receivedKg: progress.receivedKg,
          receivedCones: progress.receivedCones,
          packedKg: progress.packedKg,
          packedCones: progress.packedCones,
          dispatchedKg: progress.dispatchedKg,
          dispatchedCones: progress.dispatchedCones,
          pendingKg: roundKg3(progress.orderedKg - progress.dispatchedKg),
          pendingCones: progress.orderedCones - progress.dispatchedCones,
        });
      }
      orderFlowRows.sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.orderId.localeCompare(b.orderId),
      );
    }

    const packingRows: PackingGodownRow[] = [];
    if (tab === "packing_godown") {
      const groups = new Map<string, PackingGodownRow>();
      const groupOf = (row: {
        lotNo: string;
        denier: string;
        colorId: string | null;
        colorLabel: string;
      }) => {
        const key = `${row.lotNo}|${row.denier}|${row.colorId ?? ""}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            key,
            lotNo: row.lotNo,
            denier: row.denier,
            colorId: row.colorId,
            colorLabel: row.colorLabel,
            receivedKg: 0,
            packedKg: 0,
            dispatchedKg: 0,
            readyBoxes: 0,
            readyKg: 0,
          };
          groups.set(key, group);
        }
        return group;
      };
      for (const receive of receives) {
        for (const row of receive.rows) {
          if (row.isReject) continue;
          groupOf(row).receivedKg += packingBoxWeights(
            row,
            receive.tubeGrams,
            receive.boxGrams,
          ).netKg;
        }
      }
      for (const packing of packings) {
        groupOf(packing).packedKg += packingTotals(
          packing.boxes,
          packing.tubeGrams,
          packing.boxGrams,
        ).totalNetKg;
      }
      for (const challan of challans) {
        for (const row of challan.rows) {
          groupOf(row).dispatchedKg += challanRowWeights(row, challan).netKg;
        }
      }
      // Ready cartons come from the whole free pool, including receives that
      // arrived already packed; the server reads them unfiltered by words.
      const colorNameById = new Map(
        allMasters()
          .filter((master) => master.kind === "color")
          .map((master) => [master.id, master.name]),
      );
      for (const stock of operations.availableStock(company)) {
        const group = groupOf({
          lotNo: stock.lotNo ?? "",
          denier: stock.denier ?? "",
          colorId: stock.colorId,
          colorLabel: stock.colorId
            ? (colorNameById.get(stock.colorId) ?? "")
            : "",
        });
        group.readyKg += stock.kg ?? 0;
        group.readyBoxes += 1;
      }
      for (const group of groups.values()) {
        packingRows.push({
          ...group,
          receivedKg: roundKg3(group.receivedKg),
          packedKg: roundKg3(group.packedKg),
          dispatchedKg: roundKg3(group.dispatchedKg),
          readyKg: roundKg3(group.readyKg),
        });
      }
      packingRows.sort(
        (a, b) =>
          a.lotNo.localeCompare(b.lotNo) ||
          a.denier.localeCompare(b.denier) ||
          a.colorLabel.localeCompare(b.colorLabel),
      );
    }

    const alerts: AnalysisAlertRow[] = [];
    for (const receive of receives) {
      if (receive.sendLinks.length) continue;
      alerts.push({
        kind: "unmatched_receive",
        refId: receive.id,
        refNo: receive.receiveNo,
        message: `Receive ${receive.receiveNo} is not matched to any send.`,
        netKg: roundKg3(receive.totalGoodKg),
      });
    }
    for (const packing of packings) {
      if (packing.orderId || packing.sourceReceiveId) continue;
      const refNo = packing.lotNo || packing.boxes[0]?.boxNo || "Packing";
      alerts.push({
        kind: "unmatched_packing",
        refId: packing.id,
        refNo,
        message: `Packing ${refNo} has no order or receive link.`,
        netKg: roundKg3(
          packingTotals(packing.boxes, packing.tubeGrams, packing.boxGrams)
            .totalNetKg,
        ),
      });
    }
    for (const challan of challans) {
      if (challan.orderId) continue;
      if (challan.rows.some((row) => row.sourceBatchId !== null)) continue;
      alerts.push({
        kind: "unmatched_challan",
        refId: challan.id,
        refNo: challan.challanNo,
        message: `Challan ${challan.challanNo} has no box or order link.`,
        netKg: roundKg3(challan.totalNetKg),
      });
    }
    for (const send of sends) {
      const progress = progressOf(send);
      if (send.closedManually || progress.pendingStatus === "completed")
        continue;
      const pending = progress.pendingKg;
      if (pending <= 0) continue;
      const days = alertDays.get(send.jobWorkerId) ?? 7;
      if (daysBetween(send.dueDate ?? send.date, today) <= days) continue;
      alerts.push({
        kind: "overdue_job_work",
        refId: send.id,
        refNo: send.sendNo,
        message: `Send ${send.sendNo} has ${pending} kg pending with ${send.jobWorkerName}.`,
        netKg: pending,
      });
    }
    for (const receive of receives) {
      if (receive.totalRejectKg <= 0) continue;
      alerts.push({
        kind: "reject",
        refId: receive.id,
        refNo: receive.receiveNo,
        message: `${receive.totalRejectKg} kg rejected in ${receive.receiveNo}.`,
        netKg: roundKg3(receive.totalRejectKg),
      });
    }
    for (const balance of balances) {
      const signedPendingKg = roundKg3(
        balance.sentKg - balance.receivedKg - balance.rejectKg,
      );
      if (signedPendingKg < 0)
        alerts.push({
          kind: "pending_job_work",
          refId: balance.jobWorkerId,
          refNo: balance.jobWorkerName,
          message: `Received more than sent for ${balance.lotNo || "no lot"} (${signedPendingKg} kg).`,
          netKg: Math.abs(signedPendingKg),
        });
      if (balance.lossGainPercent < -10)
        alerts.push({
          kind: "pending_job_work",
          refId: balance.jobWorkerId,
          refNo: balance.jobWorkerName,
          message: `Process loss ${Math.abs(balance.lossGainPercent)}% for ${balance.lotNo || "no lot"}.`,
          netKg: Math.abs(balance.lossGainKg),
        });
    }

    const sentKg = sends.reduce((sum, row) => sum + row.totalNetKg, 0);
    const receivedKg = receives.reduce((sum, row) => sum + row.totalGoodKg, 0);
    const receivedRejectKg = receives.reduce(
      (sum, row) => sum + row.totalRejectKg,
      0,
    );
    const response: AnalysisResponse = {
      tab,
      jobWorkerRows: tab === "job_worker" ? balances : [],
      orderFlowRows,
      packingRows,
      alerts,
      totals: {
        sentKg: roundKg3(sentKg),
        receivedKg: roundKg3(receivedKg),
        pendingKg: roundKg3(
          Math.max(0, sentKg - (receivedKg + receivedRejectKg)),
        ),
        packedKg: roundKg3(
          packings.reduce(
            (sum, row) =>
              sum +
              packingTotals(row.boxes, row.tubeGrams, row.boxGrams).totalNetKg,
            0,
          ),
        ),
        dispatchedKg: roundKg3(
          challans.reduce((sum, row) => sum + row.totalNetKg, 0),
        ),
      },
    };
    return c.json(response);
  });

  return app;
}
