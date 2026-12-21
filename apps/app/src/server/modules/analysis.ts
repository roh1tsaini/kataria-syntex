import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import {
  challanRowWeights,
  packingBoxWeights,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  challanRecordSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import type {
  ChallanRecord,
  JobWorkReceiveRecord,
  JobWorkSendRecord,
  PackingRecord,
} from "@kataria-syntex/shared/packing-challan";
import { analysisResponseSchema } from "@kataria-syntex/shared/analysis";
import { hasAnalysisAccess } from "@kataria-syntex/shared/analysis-core";
import type {
  AnalysisAlertRow,
  AnalysisCriteria,
  AnalysisResponse,
  AnalysisTab,
  JobWorkerBalanceRow,
  OrderFlowRow,
  PackingGodownRow,
} from "@kataria-syntex/shared/analysis-core";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";

import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { WorkRoleAccess } from "@kataria-syntex/shared/work-role-core";
import { AuthorizationError } from "../auth/permissions";
import {
  batches,
  colors,
  jobWorkers,
  operationRecords,
  orders,
} from "../db/schema";
import type { Database } from "../lib/db";
import { hydrateOrdersConcurrent, orderProgressFor } from "./orders";
import { allocateReceiveCredits, jobWorkSendProgress } from "./job-work";

type AnalysisFilter = Omit<AnalysisCriteria, "company">;

const OPERATION_KINDS = [
  "packing",
  "challan",
  "job_work_send",
  "job_work_receive",
] as const;

type Person = { role: string; workRole: WorkRoleAccess | null } | null;

type Decoded = {
  packing: PackingRecord[];
  challans: ChallanRecord[];
  sends: JobWorkSendRecord[];
  receives: JobWorkReceiveRecord[];
};

function todayIst(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

function haystack(values: readonly (string | number | null | undefined)[]) {
  return values.filter(Boolean).join(" ").toLowerCase();
}

function matchesQuery(text: string, query: string | undefined): boolean {
  if (!query) return true;
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((word) => text.includes(word));
}

function decodeRows(rows: readonly { kind: string; data: string }[]): Decoded {
  const decoded: Decoded = {
    packing: [],
    challans: [],
    sends: [],
    receives: [],
  };
  for (const row of rows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.data);
    } catch {
      continue;
    }
    if (row.kind === "packing") {
      const record = packingRecordSchema.safeParse(parsed);
      if (record.success) decoded.packing.push(record.data);
    } else if (row.kind === "challan") {
      const record = challanRecordSchema.safeParse(parsed);
      if (record.success) decoded.challans.push(record.data);
    } else if (row.kind === "job_work_send") {
      const record = jobWorkSendRecordSchema.safeParse(parsed);
      if (record.success) decoded.sends.push(record.data);
    } else if (row.kind === "job_work_receive") {
      const record = jobWorkReceiveRecordSchema.safeParse(parsed);
      if (record.success) decoded.receives.push(record.data);
    }
  }
  return decoded;
}

function filterRecords(decoded: Decoded, criteria: AnalysisFilter): Decoded {
  const q = criteria.q;
  return {
    ...decoded,
    packing: decoded.packing.filter((record) =>
      matchesQuery(
        haystack([
          record.lotNo,
          record.denier,
          record.colorLabel,
          record.customerName,
          record.orderNo,
          record.remarks,
          ...record.boxes.map((box) => box.boxNo),
        ]),
        q,
      ),
    ),
    challans: decoded.challans.filter((record) =>
      matchesQuery(
        haystack([
          record.challanNo,
          record.partyName,
          record.orderNo,
          record.remarks,
          ...record.rows.map((row) => row.lotNo),
          ...record.rows.map((row) => row.denier),
        ]),
        q,
      ),
    ),
    sends: decoded.sends.filter(
      (record) =>
        (!criteria.jobWorker || record.jobWorkerId === criteria.jobWorker) &&
        matchesQuery(
          haystack([
            record.sendNo,
            record.jobWorkerName,
            record.orderNo,
            record.remarks,
            ...record.rows.map((row) => row.lotNo),
            ...record.rows.map((row) => row.denier),
            ...record.rows.map((row) => row.colorLabel),
          ]),
          q,
        ),
    ),
    receives: decoded.receives.filter(
      (record) =>
        (!criteria.jobWorker || record.jobWorkerId === criteria.jobWorker) &&
        matchesQuery(
          haystack([
            record.receiveNo,
            record.jobWorkerName,
            record.workerChallanNo,
            record.orderNo,
            record.remarks,
            ...record.rows.map((row) => row.lotNo),
            ...record.rows.map((row) => row.denier),
            ...record.rows.map((row) => row.colorLabel),
          ]),
          q,
        ),
    ),
  };
}

type Balance = {
  jobWorkerId: string;
  jobWorkerName: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  sentCones: number;
  receivedCones: number;
  sentKg: number;
  receivedKg: number;
  rejectKg: number;
  rejectCones: number;
  oldestSend: string | null;
};

function balanceKey(
  jobWorkerId: string,
  lotNo: string,
  denier: string,
  colorId: string | null,
) {
  return `${jobWorkerId}|${lotNo}|${denier}|${colorId ?? ""}`;
}

function jobWorkerBalances(decoded: Decoded): JobWorkerBalanceRow[] {
  // Send-level pending first, so daysPending only counts sends still waiting.
  const credits = allocateReceiveCredits(decoded.sends, decoded.receives);
  const sendPending = new Map(
    decoded.sends.map((send) => {
      const progress = jobWorkSendProgress(send, credits.get(send.id));
      return [
        send.id,
        !send.closedManually &&
          progress.pendingStatus !== "completed" &&
          progress.pendingKg > 0,
      ] as const;
    }),
  );
  const balances = new Map<string, Balance>();
  const entry = (
    jobWorkerId: string,
    jobWorkerName: string,
    lotNo: string,
    denier: string,
    colorId: string | null,
    colorLabel: string,
  ) => {
    const key = balanceKey(jobWorkerId, lotNo, denier, colorId);
    const found = balances.get(key);
    if (found) return found;
    const created: Balance = {
      jobWorkerId,
      jobWorkerName,
      lotNo,
      denier,
      colorId,
      colorLabel,
      sentCones: 0,
      receivedCones: 0,
      sentKg: 0,
      receivedKg: 0,
      rejectKg: 0,
      rejectCones: 0,
      oldestSend: null,
    };
    balances.set(key, created);
    return created;
  };
  for (const send of decoded.sends)
    for (const row of send.rows) {
      const balance = entry(
        send.jobWorkerId,
        send.jobWorkerName,
        row.lotNo,
        row.denier,
        row.colorId,
        row.colorLabel,
      );
      balance.sentCones += Math.round(Number(row.cones) || 0);
      balance.sentKg += challanRowWeights(row).netKg;
      // Only a send still awaiting receipt ages the bucket.
      if (sendPending.get(send.id)) {
        if (!balance.oldestSend || send.date < balance.oldestSend)
          balance.oldestSend = send.date;
      }
    }
  for (const receive of decoded.receives)
    for (const row of receive.rows) {
      const balance = entry(
        receive.jobWorkerId,
        receive.jobWorkerName,
        row.lotNo,
        row.denier,
        row.colorId,
        row.colorLabel,
      );
      const weight = packingBoxWeights(
        row,
        receive.tubeGrams,
        receive.boxGrams,
      ).netKg;
      const cones = Math.round(Number(row.cones) || 0);
      if (row.isReject) {
        balance.rejectKg += weight;
        balance.rejectCones += cones;
      } else {
        balance.receivedKg += weight;
        balance.receivedCones += cones;
      }
    }
  const today = todayIst();
  return [...balances.values()]
    .map((balance): JobWorkerBalanceRow => {
      const sentKg = roundKg3(balance.sentKg);
      const receivedKg = roundKg3(balance.receivedKg);
      const rejectKg = roundKg3(balance.rejectKg);
      const lossGainKg = roundKg3(receivedKg - sentKg);
      return {
        jobWorkerId: balance.jobWorkerId,
        jobWorkerName: balance.jobWorkerName,
        lotNo: balance.lotNo,
        denier: balance.denier,
        colorId: balance.colorId,
        colorLabel: balance.colorLabel,
        sentCones: balance.sentCones,
        receivedCones: balance.receivedCones,
        pendingCones: Math.max(
          0,
          balance.sentCones - balance.receivedCones - balance.rejectCones,
        ),
        sentKg,
        receivedKg,
        pendingKg: roundKg3(Math.max(0, sentKg - (receivedKg + rejectKg))),
        daysPending: balance.oldestSend
          ? daysBetween(balance.oldestSend, today)
          : 0,
        lossGainKg,
        lossGainPercent: sentKg ? roundKg3((lossGainKg / sentKg) * 100) : 0,
        rejectKg,
        rejectCones: balance.rejectCones,
      };
    })
    .sort(
      (a, b) =>
        a.jobWorkerName.localeCompare(b.jobWorkerName) ||
        a.lotNo.localeCompare(b.lotNo) ||
        a.denier.localeCompare(b.denier) ||
        a.colorLabel.localeCompare(b.colorLabel),
    );
}

async function orderFlows(
  db: Database,
  companyId: string,
  criteria: AnalysisFilter,
): Promise<OrderFlowRow[]> {
  const rows = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.companyId, companyId),
        isNull(orders.deletedAt),
        criteria.first ? gte(orders.date, criteria.first) : undefined,
        criteria.last ? lte(orders.date, criteria.last) : undefined,
      ),
    )
    .orderBy(asc(orders.date), asc(orders.id));
  const records = await hydrateOrdersConcurrent(db, rows);
  const visible = records.filter((record) =>
    matchesQuery(
      haystack([
        formatOrderNumber(record.number),
        record.partyName,
        record.status,
        ...record.lines.map((line) => line.denier),
        ...record.lines.map((line) => line.colorName ?? ""),
      ]),
      criteria.q,
    ),
  );
  const progress = await orderProgressFor(db, companyId, visible);
  return visible.map((record) => {
    const trace = progress.get(record.id);
    return {
      orderId: record.id,
      orderNumber: record.number,
      date: record.date,
      partyName: record.partyName,
      status: record.status,
      orderedKg: trace?.orderedKg ?? 0,
      orderedCones: trace?.orderedCones ?? 0,
      sentKg: trace?.sentKg ?? 0,
      sentCones: trace?.sentCones ?? 0,
      receivedKg: trace?.receivedKg ?? 0,
      receivedCones: trace?.receivedCones ?? 0,
      packedKg: trace?.packedKg ?? 0,
      packedCones: trace?.packedCones ?? 0,
      dispatchedKg: trace?.dispatchedKg ?? 0,
      dispatchedCones: trace?.dispatchedCones ?? 0,
      pendingKg: roundKg3((trace?.orderedKg ?? 0) - (trace?.dispatchedKg ?? 0)),
      pendingCones: (trace?.orderedCones ?? 0) - (trace?.dispatchedCones ?? 0),
    };
  });
}

type Godown = {
  key: string;
  lotNo: string;
  denier: string;
  colorId: string | null;
  colorLabel: string;
  receivedKg: number;
  packedKg: number;
  dispatchedKg: number;
  readyBoxes: number;
  readyKg: number;
};

function godownRows(
  decoded: Decoded,
  ready: readonly {
    lotNo: string | null;
    denier: string | null;
    colorId: string | null;
    colorLabel: string | null;
    boxes: number;
    kg: number;
  }[],
): PackingGodownRow[] {
  const groups = new Map<string, Godown>();
  const entry = (
    lotNo: string,
    denier: string,
    colorId: string | null,
    colorLabel: string,
  ) => {
    const key = `${lotNo}|${denier}|${colorId ?? ""}`;
    const found = groups.get(key);
    if (found) return found;
    const created: Godown = {
      key,
      lotNo,
      denier,
      colorId,
      colorLabel,
      receivedKg: 0,
      packedKg: 0,
      dispatchedKg: 0,
      readyBoxes: 0,
      readyKg: 0,
    };
    groups.set(key, created);
    return created;
  };
  for (const receive of decoded.receives)
    for (const row of receive.rows) {
      if (row.isReject) continue;
      entry(row.lotNo, row.denier, row.colorId, row.colorLabel).receivedKg +=
        packingBoxWeights(row, receive.tubeGrams, receive.boxGrams).netKg;
    }
  for (const packing of decoded.packing)
    entry(
      packing.lotNo,
      packing.denier,
      packing.colorId,
      packing.colorLabel,
    ).packedKg += packing.totalNetKg;
  for (const challan of decoded.challans)
    for (const row of challan.rows)
      entry(row.lotNo, row.denier, row.colorId, row.colorLabel).dispatchedKg +=
        challanRowWeights(row, challan).netKg;
  for (const row of ready) {
    const group = entry(
      row.lotNo ?? "",
      row.denier ?? "",
      row.colorId ?? null,
      row.colorLabel ?? "",
    );
    group.readyKg += row.kg;
    group.readyBoxes += row.boxes;
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      receivedKg: roundKg3(group.receivedKg),
      packedKg: roundKg3(group.packedKg),
      dispatchedKg: roundKg3(group.dispatchedKg),
      readyKg: roundKg3(group.readyKg),
    }))
    .sort(
      (a, b) =>
        a.lotNo.localeCompare(b.lotNo) ||
        a.denier.localeCompare(b.denier) ||
        a.colorLabel.localeCompare(b.colorLabel),
    );
}

async function alerts(
  db: Database,
  decoded: Decoded,
  balances: readonly JobWorkerBalanceRow[],
): Promise<AnalysisAlertRow[]> {
  const result: AnalysisAlertRow[] = [];
  for (const receive of decoded.receives) {
    if (receive.sendLinks.length) continue;
    result.push({
      kind: "unmatched_receive",
      refId: receive.id,
      refNo: receive.receiveNo,
      message: `Receive ${receive.receiveNo} is not matched to any send.`,
      netKg: roundKg3(receive.totalGoodKg),
    });
  }
  for (const packing of decoded.packing) {
    if (packing.orderId || packing.sourceReceiveId) continue;
    const refNo = packing.lotNo || packing.boxes[0]?.boxNo || "Packing";
    result.push({
      kind: "unmatched_packing",
      refId: packing.id,
      refNo,
      message: `Packing ${refNo} has no order or receive link.`,
      netKg: roundKg3(packing.totalNetKg),
    });
  }
  for (const challan of decoded.challans) {
    if (challan.orderId) continue;
    if (challan.rows.some((row) => row.sourceBatchId !== null)) continue;
    result.push({
      kind: "unmatched_challan",
      refId: challan.id,
      refNo: challan.challanNo,
      message: `Challan ${challan.challanNo} has no box or order link.`,
      netKg: roundKg3(challan.totalNetKg),
    });
  }
  const workerIds = [...new Set(decoded.sends.map((send) => send.jobWorkerId))];
  const alertDays = new Map<string, number>();
  if (workerIds.length) {
    const rows = await db
      .select({ partyId: jobWorkers.partyId, alertDays: jobWorkers.alertDays })
      .from(jobWorkers)
      .where(inArray(jobWorkers.partyId, workerIds));
    for (const row of rows)
      if (row.alertDays !== null) alertDays.set(row.partyId, row.alertDays);
  }
  const credits = allocateReceiveCredits(decoded.sends, decoded.receives);
  const today = todayIst();
  for (const send of decoded.sends) {
    const progress = jobWorkSendProgress(send, credits.get(send.id));
    if (send.closedManually || progress.pendingStatus === "completed") continue;
    const pending = progress.pendingKg;
    if (pending <= 0) continue;
    const days = alertDays.get(send.jobWorkerId) ?? 7;
    if (daysBetween(send.dueDate ?? send.date, today) <= days) continue;
    result.push({
      kind: "overdue_job_work",
      refId: send.id,
      refNo: send.sendNo,
      message: `Send ${send.sendNo} has ${pending} kg pending with ${send.jobWorkerName}.`,
      netKg: pending,
    });
  }
  for (const receive of decoded.receives) {
    if (receive.totalRejectKg <= 0) continue;
    result.push({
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
      result.push({
        kind: "pending_job_work",
        refId: balance.jobWorkerId,
        refNo: balance.jobWorkerName,
        message: `Received more than sent for ${balance.lotNo || "no lot"} (${signedPendingKg} kg).`,
        netKg: Math.abs(signedPendingKg),
      });
    if (balance.lossGainPercent < -10)
      result.push({
        kind: "pending_job_work",
        refId: balance.jobWorkerId,
        refNo: balance.jobWorkerName,
        message: `Process loss ${Math.abs(balance.lossGainPercent)}% for ${balance.lotNo || "no lot"}.`,
        netKg: Math.abs(balance.lossGainKg),
      });
  }
  return result;
}

function totals(decoded: Decoded) {
  const sentKg = decoded.sends.reduce(
    (sum, record) => sum + record.totalNetKg,
    0,
  );
  const receivedKg = decoded.receives.reduce(
    (sum, record) => sum + record.totalGoodKg,
    0,
  );
  const receivedRejectKg = decoded.receives.reduce(
    (sum, record) => sum + record.totalRejectKg,
    0,
  );
  const packedKg = decoded.packing.reduce(
    (sum, record) => sum + record.totalNetKg,
    0,
  );
  const dispatchedKg = decoded.challans.reduce(
    (sum, record) => sum + record.totalNetKg,
    0,
  );
  return {
    sentKg: roundKg3(sentKg),
    receivedKg: roundKg3(receivedKg),
    pendingKg: roundKg3(Math.max(0, sentKg - (receivedKg + receivedRejectKg))),
    packedKg: roundKg3(packedKg),
    dispatchedKg: roundKg3(dispatchedKg),
  };
}

export function canReadAnalysis(user: Person): boolean {
  return hasAnalysisAccess((permission) => canWork(user, permission));
}

export async function readAnalysis(
  db: Database,
  user: Person,
  companyId: string,
  criteria: AnalysisFilter,
): Promise<AnalysisResponse> {
  if (!canReadAnalysis(user)) throw new AuthorizationError();
  const tab: AnalysisTab = criteria.tab ?? "job_worker";

  const rows = await db
    .select({
      id: operationRecords.id,
      kind: operationRecords.kind,
      date: operationRecords.date,
      data: operationRecords.data,
    })
    .from(operationRecords)
    .where(
      and(
        eq(operationRecords.companyId, companyId),
        isNull(operationRecords.deletedAt),
        inArray(operationRecords.kind, [...OPERATION_KINDS]),
        criteria.first ? gte(operationRecords.date, criteria.first) : undefined,
        criteria.last ? lte(operationRecords.date, criteria.last) : undefined,
      ),
    )
    .orderBy(asc(operationRecords.date), asc(operationRecords.id));

  const decoded = filterRecords(decodeRows(rows), criteria);
  const balances = jobWorkerBalances(decoded);

  const flows =
    tab === "order_flow" ? await orderFlows(db, companyId, criteria) : [];
  const ready =
    tab === "packing_godown"
      ? await db
          .select({
            lotNo: batches.lotNo,
            denier: batches.denier,
            colorId: batches.colorId,
            colorLabel: colors.name,
            boxes: count().mapWith(Number).as("ready_boxes"),
            kg: sql<number>`round(coalesce(sum(${batches.kg}), 0), 3)`
              .mapWith(Number)
              .as("ready_kg"),
          })
          .from(batches)
          .leftJoin(colors, eq(colors.id, batches.colorId))
          .where(
            and(
              eq(batches.companyId, companyId),
              eq(batches.holderId, companyId),
              eq(batches.holderType, "factory"),
              eq(batches.ownerId, companyId),
              eq(batches.ownerType, "company"),
              eq(batches.stage, "packed"),
              isNull(batches.deletedAt),
              eq(batches.quantityReviewRequired, 0),
              eq(batches.allMaterialMoved, 0),
              eq(batches.allocatedKg, 0),
              gt(batches.kg, 0),
            ),
          )
          .groupBy(batches.lotNo, batches.denier, batches.colorId, colors.name)
      : [];

  return analysisResponseSchema.parse({
    tab,
    jobWorkerRows: tab === "job_worker" ? balances : [],
    orderFlowRows: flows,
    packingRows: tab === "packing_godown" ? godownRows(decoded, ready) : [],
    alerts: await alerts(db, decoded, balances),
    totals: totals(decoded),
  });
}
