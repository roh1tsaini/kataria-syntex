import {
  and,
  asc,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  boxWeights,
  challanRowWeights,
  roundKg3,
} from "@kataria-syntex/shared/challan-core";
import {
  challanRecordSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
} from "@kataria-syntex/shared/challan";
import type {
  ChallanRecord,
  JobWorkReceiveRecord,
  JobWorkSendRecord,
} from "@kataria-syntex/shared/challan";
import { analysisResponseSchema } from "@kataria-syntex/shared/analysis";
import type {
  AnalysisAlertRow,
  AnalysisCriteria,
  AnalysisResponse,
  AnalysisTab,
  JobWorkerBalanceRow,
  OrderFlowRow,
} from "@kataria-syntex/shared/analysis-core";
import { formatOrderNumber } from "@kataria-syntex/shared/orders-core";

import {
  colors,
  operationRecords,
  orderLines,
  orders,
  parties,
} from "../db/schema";
import type { Database } from "../lib/db";
import { containsWord } from "../lib/register-read";
import { hydrateOrdersConcurrent, orderProgressFor } from "./orders";
import {
  allocateReceiveCredits,
  jobWorkSendProgress,
  loadJobWorkSendCreditContext,
  type JobWorkSendCreditContext,
} from "./job-work";

type AnalysisFilter = Omit<AnalysisCriteria, "company">;

const OPERATION_KINDS = [
  "challan",
  "job_work_send",
  "job_work_receive",
] as const;

type Decoded = {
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

/**
 * SQL prefilter words stay ASCII and free of JSON escapes, so a JSON array
 * extract still contains any value the JavaScript haystack would match. The
 * JavaScript filter stays authoritative; unsafe words simply skip the SQL
 * narrowing and load the wider set.
 */
function safeSqlWord(word: string): boolean {
  return /^[\x21-\x7e]+$/.test(word) && !/["\\]/.test(word);
}

const jsonField = (path: string) =>
  sql`json_unquote(json_extract(${operationRecords.data}, ${path}))`;
const jsonList = (path: string) =>
  sql`cast(json_extract(${operationRecords.data}, ${path}) as char)`;

function challanSearchWord(word: string): SQL {
  return containsWord(
    word,
    jsonField("$.challanNo"),
    jsonField("$.partyName"),
    jsonField("$.orderNo"),
    jsonField("$.remarks"),
    jsonList("$.rows[*].lotNo"),
    jsonList("$.rows[*].denier"),
  )!;
}

function sendSearchWord(word: string): SQL {
  return containsWord(
    word,
    jsonField("$.sendNo"),
    jsonField("$.jobWorkerName"),
    jsonField("$.orderNo"),
    jsonField("$.remarks"),
    jsonList("$.rows[*].lotNo"),
    jsonList("$.rows[*].denier"),
    jsonList("$.rows[*].colorLabel"),
  )!;
}

function receiveSearchWord(word: string): SQL {
  return containsWord(
    word,
    jsonField("$.receiveNo"),
    jsonField("$.jobWorkerName"),
    jsonField("$.workerChallanNo"),
    jsonField("$.orderNo"),
    jsonField("$.remarks"),
    jsonList("$.rows[*].lotNo"),
    jsonList("$.rows[*].denier"),
    jsonList("$.rows[*].colorLabel"),
  )!;
}

function operationSearchCondition(word: string): SQL {
  return or(
    and(eq(operationRecords.kind, "challan"), challanSearchWord(word)),
    and(eq(operationRecords.kind, "job_work_send"), sendSearchWord(word)),
    and(eq(operationRecords.kind, "job_work_receive"), receiveSearchWord(word)),
  )!;
}

function guardedJson(condition: SQL): SQL {
  return sql`case when json_valid(${operationRecords.data}) = 1 then (${condition}) else 0 end`;
}

function decodeRows(rows: readonly { kind: string; data: string }[]): Decoded {
  const decoded: Decoded = {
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
    if (row.kind === "challan") {
      const record = challanRecordSchema.safeParse(parsed);
      // Custom challans are standalone numbering records, never dispatch.
      if (record.success && record.data.challanType !== "custom")
        decoded.challans.push(record.data);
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

function jobWorkerBalances(
  decoded: Decoded,
  creditContext?: JobWorkSendCreditContext,
): JobWorkerBalanceRow[] {
  // Send-level pending first, so daysPending only counts sends still waiting.
  // The credit split reads the full connected component, so a sibling send
  // or receive outside the analysis filters still takes its share.
  const credits = allocateReceiveCredits(
    creditContext
      ? [...decoded.sends, ...creditContext.siblings]
      : decoded.sends,
    creditContext ? creditContext.receives : decoded.receives,
  );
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
      const weight = boxWeights(row, receive.tareItems).netKg;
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
  const qWords = (criteria.q ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const safeWords = qWords.filter(safeSqlWord);
  const partyName = sql`coalesce(${parties.name}, 'Unknown party')`;
  const orderSearch = (word: string) =>
    or(
      containsWord(word, sql`concat('ORD-', ${orders.number})`),
      containsWord(word, partyName),
      containsWord(word, orders.status),
      exists(
        db
          .select({ id: orderLines.id })
          .from(orderLines)
          .leftJoin(colors, eq(colors.id, orderLines.colorId))
          .where(
            and(
              eq(orderLines.orderId, orders.id),
              containsWord(word, orderLines.denier, colors.name),
            ),
          ),
      ),
    );
  const rows = await db
    .select({ ...getTableColumns(orders), partyName: parties.name })
    .from(orders)
    .leftJoin(parties, eq(parties.id, orders.partyId))
    .where(
      and(
        eq(orders.companyId, companyId),
        isNull(orders.deletedAt),
        criteria.first ? gte(orders.date, criteria.first) : undefined,
        criteria.last ? lte(orders.date, criteria.last) : undefined,
        ...safeWords.map((word) => orderSearch(word)),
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
      dispatchedKg: trace?.dispatchedKg ?? 0,
      dispatchedCones: trace?.dispatchedCones ?? 0,
      pendingKg: roundKg3((trace?.orderedKg ?? 0) - (trace?.dispatchedKg ?? 0)),
      pendingCones: (trace?.orderedCones ?? 0) - (trace?.dispatchedCones ?? 0),
    };
  });
}

type UnmatchedChallan = {
  id: string;
  challanNo: string;
  totalNetKg: number;
};

function alerts(
  decoded: Decoded,
  balances: readonly JobWorkerBalanceRow[],
  unmatchedChallans: readonly UnmatchedChallan[],
): AnalysisAlertRow[] {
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
  for (const challan of unmatchedChallans) {
    result.push({
      kind: "unmatched_challan",
      refId: challan.id,
      refNo: challan.challanNo,
      message: `Challan ${challan.challanNo} has no order link.`,
      netKg: roundKg3(challan.totalNetKg),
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
    if (balance.lossGainPercent < -10) {
      const lossPercent =
        Math.round(Math.abs(balance.lossGainPercent) * 10) / 10;
      result.push({
        kind: "pending_job_work",
        refId: balance.jobWorkerId,
        refNo: balance.jobWorkerName,
        message: `Process loss ${lossPercent}% for ${balance.lotNo || "no lot"}.`,
        netKg: Math.abs(balance.lossGainKg),
      });
    }
  }
  return result;
}

function totals(decoded: Decoded, dispatchedKg: number) {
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
  return {
    sentKg: roundKg3(sentKg),
    receivedKg: roundKg3(receivedKg),
    pendingKg: roundKg3(Math.max(0, sentKg - (receivedKg + receivedRejectKg))),
    dispatchedKg: roundKg3(dispatchedKg),
  };
}

type ChallanSummary = {
  dispatchedKg: number;
  unmatched: UnmatchedChallan[];
};

async function readChallanSummary(
  db: Database,
  companyId: string,
  criteria: AnalysisFilter,
): Promise<ChallanSummary> {
  const validChallan = and(
    eq(operationRecords.kind, "challan"),
    eq(operationRecords.companyId, companyId),
    isNull(operationRecords.deletedAt),
    criteria.first ? gte(operationRecords.date, criteria.first) : undefined,
    criteria.last ? lte(operationRecords.date, criteria.last) : undefined,
    sql`json_valid(${operationRecords.data}) = 1`,
    sql`json_type(json_extract(${operationRecords.data}, '$.id')) = 'STRING'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.date')) = 'STRING'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.challanNo')) = 'STRING'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.challanType')) = 'STRING'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.rows')) = 'ARRAY'`,
    sql`json_type(json_extract(${operationRecords.data}, '$.totalNetKg')) in ('INTEGER', 'DOUBLE', 'DECIMAL', 'UNSIGNED INTEGER')`,
    sql`json_type(json_extract(${operationRecords.data}, '$.totalCones')) in ('INTEGER', 'DOUBLE', 'DECIMAL', 'UNSIGNED INTEGER')`,
    sql`json_unquote(json_extract(${operationRecords.data}, '$.challanType')) = 'delivery'`,
  );
  const [sumRows, unmatchedRows] = await Promise.all([
    db
      .select({
        dispatchedKg:
          sql<number>`coalesce(sum(cast(coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), 0) as double)), 0)`
            .mapWith(Number)
            .as("dispatched_kg"),
      })
      .from(operationRecords)
      .where(validChallan),
    db
      .select({
        id: sql<string>`json_unquote(json_extract(${operationRecords.data}, '$.id'))`.as(
          "challan_id",
        ),
        challanNo:
          sql<string>`json_unquote(json_extract(${operationRecords.data}, '$.challanNo'))`.as(
            "challan_no",
          ),
        totalNetKg:
          sql<number>`cast(coalesce(json_extract(${operationRecords.data}, '$.totalNetKg'), 0) as double)`
            .mapWith(Number)
            .as("total_net_kg"),
      })
      .from(operationRecords)
      .where(
        and(
          validChallan,
          sql`(json_extract(${operationRecords.data}, '$.orderId') is null or json_type(json_extract(${operationRecords.data}, '$.orderId')) = 'NULL' or json_unquote(json_extract(${operationRecords.data}, '$.orderId')) = '')`,
        ),
      )
      .orderBy(asc(operationRecords.date), asc(operationRecords.id)),
  ]);
  return {
    dispatchedKg: sumRows[0]?.dispatchedKg ?? 0,
    unmatched: unmatchedRows,
  };
}

export async function readAnalysis(
  db: Database,
  companyId: string,
  criteria: AnalysisFilter,
): Promise<AnalysisResponse> {
  const tab: AnalysisTab = criteria.tab ?? "job_worker";
  const qWords = (criteria.q ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const hasQuery = qWords.length > 0;
  const safeWords = qWords.filter(safeSqlWord);
  const jobWorkerCondition = criteria.jobWorker
    ? sql`case when json_valid(${operationRecords.data}) = 1 then (${operationRecords.kind} = 'challan' or json_unquote(json_extract(${operationRecords.data}, '$.jobWorkerId')) = ${criteria.jobWorker}) else 0 end`
    : undefined;
  const qConditions = safeWords.map((word) =>
    guardedJson(operationSearchCondition(word)),
  );
  const baseWhere = and(
    eq(operationRecords.companyId, companyId),
    isNull(operationRecords.deletedAt),
    criteria.first ? gte(operationRecords.date, criteria.first) : undefined,
    criteria.last ? lte(operationRecords.date, criteria.last) : undefined,
    jobWorkerCondition,
    ...qConditions,
  );
  const rowsQuery = db
    .select({
      id: operationRecords.id,
      kind: operationRecords.kind,
      date: operationRecords.date,
      data: operationRecords.data,
    })
    .from(operationRecords)
    .where(
      and(
        baseWhere,
        hasQuery
          ? inArray(operationRecords.kind, [...OPERATION_KINDS])
          : inArray(operationRecords.kind, [
              "job_work_send",
              "job_work_receive",
            ]),
      ),
    )
    .orderBy(asc(operationRecords.date), asc(operationRecords.id));

  const [rows, flows, challanSummary] = await Promise.all([
    rowsQuery,
    tab === "order_flow"
      ? orderFlows(db, companyId, criteria)
      : Promise.resolve<OrderFlowRow[]>([]),
    hasQuery
      ? Promise.resolve<ChallanSummary | undefined>(undefined)
      : readChallanSummary(db, companyId, criteria),
  ]);

  const decoded = filterRecords(decodeRows(rows), criteria);
  const creditContext = decoded.sends.length
    ? await loadJobWorkSendCreditContext(
        db,
        companyId,
        decoded.sends.map((send) => send.id),
      )
    : undefined;
  const unmatchedChallans = hasQuery
    ? decoded.challans.filter((challan) => !challan.orderId)
    : (challanSummary?.unmatched ?? []);
  const dispatchedKg = hasQuery
    ? decoded.challans.reduce((sum, record) => sum + record.totalNetKg, 0)
    : (challanSummary?.dispatchedKg ?? 0);
  const balances = jobWorkerBalances(decoded, creditContext);
  return analysisResponseSchema.parse({
    tab,
    jobWorkerRows: tab === "job_worker" ? balances : [],
    orderFlowRows: flows,
    alerts: alerts(decoded, balances, unmatchedChallans),
    totals: totals(decoded, dispatchedKg),
  });
}
