import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { roundJobKg } from "@kataria-syntex/shared/job-work-core";
import { colorDisplayName } from "@kataria-syntex/shared/master-normalize";
import type { ShadeSystem } from "@kataria-syntex/shared/master-normalize";
import type { WorkPermission } from "@kataria-syntex/shared/work-role-core";
import {
  buildWorkerMonthlyStatement,
  workerMonthlySettlementResultSchema,
} from "@kataria-syntex/shared/worker-reconciliation";
import type {
  DyerComparisonUpsertInput,
  DyerQualityFigure,
  StatementReturnRow,
  StatementSendRow,
  StatementWorkerSummary,
  WorkerMonthlySettlementAction,
  WorkerMonthlySettlementEvent,
  WorkerMonthlySettlementRecord,
  WorkerMonthlySettlementResult,
  WorkerReconciliationResponse,
} from "@kataria-syntex/shared/worker-reconciliation";
import {
  WORKER_SHORTAGE_SETTLEMENT_SCOPE,
  currentYearMonth,
  reconciliationMonthBounds,
  reconciliationQualityLabel,
} from "@kataria-syntex/shared/worker-reconciliation-core";
import { resolveWorkerBalance } from "@kataria-syntex/shared/worker-balance";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import {
  batches,
  colors,
  companies,
  jobSends,
  parties,
  users,
  workerArrivals,
  workerMonthlyStatement,
  workerMonthlySettlementEvents,
  workerMonthlySettlements,
  workerQualityOpenings,
  workerReturnOutputs,
  workerReturnSources,
  workerSendBalances,
} from "../db/schema";
import type { Database, Transaction } from "../lib/db";
import { executeStockOperation } from "../lib/stock-operation";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { JobWorkError } from "./job-work-calculations";

type ParsedSend = {
  id: string;
  workerId: string;
  number: string;
  date: string;
  lotNo: string | null;
  denier: string | null;
  material: "raw" | "soft";
  netKg: number;
  allowanceKg: number | null;
};

type ParsedParty = {
  id: string;
  name: string;
  shortCode: string;
  city: string;
  gstin: string;
  isJobWorker: boolean;
};

type ColorInfo = {
  name: string;
  code: string;
  shadeSystem: ShadeSystem | null;
};

function parseTags(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parseQualityFigures(raw: string): DyerQualityFigure[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const figures: DyerQualityFigure[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.quality !== "string" || !item.quality.trim()) continue;
      const numOrNull = (val: unknown): number | null =>
        typeof val === "number" && Number.isFinite(val) ? val : null;
      figures.push({
        quality: reconciliationQualityLabel(item.quality),
        dyerOutKg: numOrNull(item.dyerOutKg),
        dyerReturnedKg: numOrNull(item.dyerReturnedKg),
        dyerGainKg: numOrNull(item.dyerGainKg),
        dyerClosingKg: numOrNull(item.dyerClosingKg),
      });
    }
    return figures;
  } catch {
    return [];
  }
}

/**
 * The scalars reconciliation reads out of a send, extracted in SQL so the
 * full send document (rows included) never travels to the Worker. Send
 * documents are schema-validated on write, so these paths always hold the
 * recorded types. A stored JSON null must stay SQL null: plain
 * `json_unquote` returns the text 'null' for it, which would hide the
 * batch-denier fallback and surface as a literal lot number.
 */
const reconciliationSendFields = {
  id: jobSends.id,
  workerId: jobSends.workerId,
  date: sql<
    string | null
  >`case when json_type(json_extract(${jobSends.data}, '$.date')) is null or json_type(json_extract(${jobSends.data}, '$.date')) = 'NULL' then null else json_unquote(json_extract(${jobSends.data}, '$.date')) end`,
  netKg: sql<
    number | null
  >`cast(json_extract(${jobSends.data}, '$.netKg') as double)`,
  number: sql<
    string | null
  >`case when json_type(json_extract(${jobSends.data}, '$.number')) is null or json_type(json_extract(${jobSends.data}, '$.number')) = 'NULL' then null else json_unquote(json_extract(${jobSends.data}, '$.number')) end`,
  lotNo: sql<
    string | null
  >`case when json_type(json_extract(${jobSends.data}, '$.lotNo')) is null or json_type(json_extract(${jobSends.data}, '$.lotNo')) = 'NULL' then null else json_unquote(json_extract(${jobSends.data}, '$.lotNo')) end`,
  denier: sql<
    string | null
  >`case when json_type(json_extract(${jobSends.data}, '$.denier')) is null or json_type(json_extract(${jobSends.data}, '$.denier')) = 'NULL' then null else json_unquote(json_extract(${jobSends.data}, '$.denier')) end`,
  material: sql<
    string | null
  >`case when json_type(json_extract(${jobSends.data}, '$.material')) is null or json_type(json_extract(${jobSends.data}, '$.material')) = 'NULL' then null else json_unquote(json_extract(${jobSends.data}, '$.material')) end`,
  // A stored JSON null must stay null, not cast to 0.
  allowanceKg: sql<
    number | null
  >`case when json_type(json_extract(${jobSends.data}, '$.allowanceKg')) is null or json_type(json_extract(${jobSends.data}, '$.allowanceKg')) = 'NULL' then null else cast(json_extract(${jobSends.data}, '$.allowanceKg') as double) end`,
  batchDenier: batches.denier,
};

type ExtractedSendRow = {
  id: string;
  workerId: string;
  date: string | null;
  netKg: number | null;
  number: string | null;
  lotNo: string | null;
  denier: string | null;
  material: string | null;
  allowanceKg: number | null;
  batchDenier: string | null;
};

function parseSendData(row: ExtractedSendRow): ParsedSend | null {
  const date = typeof row.date === "string" ? row.date : "";
  const netKg =
    typeof row.netKg === "number" && Number.isFinite(row.netKg) ? row.netKg : 0;
  if (!date || netKg <= 0) return null;
  const denier =
    typeof row.denier === "string" && row.denier.trim()
      ? row.denier.trim()
      : (row.batchDenier?.trim() ?? null);
  const allowanceKg =
    typeof row.allowanceKg === "number" && Number.isFinite(row.allowanceKg)
      ? row.allowanceKg
      : null;
  return {
    id: row.id,
    workerId: row.workerId,
    number:
      typeof row.number === "string" && row.number.trim()
        ? row.number.trim()
        : row.id.slice(0, 8),
    date,
    lotNo:
      typeof row.lotNo === "string" && row.lotNo.trim()
        ? row.lotNo.trim()
        : null,
    denier: denier || null,
    material: row.material === "soft" ? "soft" : "raw",
    netKg,
    allowanceKg,
  };
}

function formatShadeLabel(
  colorId: string | null,
  colorMap: ReadonlyMap<string, ColorInfo>,
): string | null {
  if (!colorId) return null;
  const color = colorMap.get(colorId);
  if (!color) return null;
  return colorDisplayName({
    name: color.name,
    code: color.code,
    shadeSystem: color.shadeSystem,
  });
}

async function lockCompany(tx: Transaction, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
    .limit(1)
    .for("update");
  if (!company) throw new JobWorkError("not_found");
}

async function lockWorker(tx: Transaction, workerId: string) {
  const [party] = await tx
    .select({ id: parties.id })
    .from(parties)
    .where(and(eq(parties.id, workerId), isNull(parties.deletedAt)))
    .limit(1)
    .for("update");
  if (!party) throw new JobWorkError("not_found");
}

function mapSettlementRow(
  row: typeof workerMonthlySettlements.$inferSelect,
  colorMap: ReadonlyMap<string, ColorInfo>,
): WorkerMonthlySettlementRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    workerId: row.workerId,
    month: row.month,
    quality: row.quality,
    colorId: row.colorId,
    shadeLabel: formatShadeLabel(row.colorId, colorMap),
    kind: row.kind === "surplus" ? "surplus" : "shortage",
    kg: roundJobKg(row.kg),
    notes: row.notes,
    status: row.status === "reversed" ? "reversed" : "active",
    revision: row.revision,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Worker summaries always cover every worker in the company, so selecting
 * one worker never empties the switcher list. Only the statement detail
 * (and its return-source links) is scoped to the selected worker.
 */
export async function readMonthlyWorkerReconciliation(
  db: Database,
  companyId: string,
  monthInput?: string,
  requestedWorkerId?: string,
): Promise<WorkerReconciliationResponse> {
  const month = monthInput ?? currentYearMonth();
  const {
    startDate,
    endDateExclusive,
    label: monthLabel,
  } = reconciliationMonthBounds(month);

  // Sends and arrivals at or after the month end cannot change this
  // month's opening or closing figures, so they stay out of the reads
  // below; their workers are still listed through the two distinct
  // worker reads, exactly as a worker with only future activity is today.
  const [
    companyRows,
    partyRows,
    colorRows,
    openingRows,
    sendRows,
    futureSendRows,
    arrivalRows,
    futureArrivalWorkerRows,
    settlementRows,
    statementRows,
    balanceRows,
  ] = await Promise.all([
    db
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.id, companyId), isNull(companies.deletedAt)))
      .limit(1),
    db
      .select({
        id: parties.id,
        name: parties.name,
        shortCode: parties.shortCode,
        city: parties.city,
        gstin: parties.gstin,
        tags: parties.tags,
      })
      .from(parties)
      .where(isNull(parties.deletedAt)),
    db
      .select({
        id: colors.id,
        name: colors.name,
        code: colors.code,
        shadeSystem: colors.shadeSystem,
      })
      .from(colors)
      .where(isNull(colors.deletedAt)),
    db
      .select({
        workerId: workerQualityOpenings.workerId,
        quality: workerQualityOpenings.quality,
        openingKg: workerQualityOpenings.openingKg,
      })
      .from(workerQualityOpenings)
      .where(eq(workerQualityOpenings.companyId, companyId)),
    db
      .select(reconciliationSendFields)
      .from(jobSends)
      .leftJoin(batches, eq(batches.id, jobSends.sourceBatchId))
      .where(
        and(
          eq(jobSends.companyId, companyId),
          lt(jobSends.date, endDateExclusive),
        ),
      ),
    db
      .select({
        workerId: jobSends.workerId,
        date: sql<
          string | null
        >`case when json_type(json_extract(${jobSends.data}, '$.date')) is null or json_type(json_extract(${jobSends.data}, '$.date')) = 'NULL' then null else json_unquote(json_extract(${jobSends.data}, '$.date')) end`,
        netKg: sql<
          number | null
        >`cast(json_extract(${jobSends.data}, '$.netKg') as double)`,
      })
      .from(jobSends)
      .where(
        and(
          eq(jobSends.companyId, companyId),
          gte(jobSends.date, endDateExclusive),
        ),
      ),
    db
      .select({
        arrivalId: workerArrivals.id,
        arrivalNetKg: workerArrivals.netKg,
        workerId: workerArrivals.workerId,
        date: workerArrivals.date,
        challanNo: workerArrivals.challanNo,
        workerInvoiceNo: workerArrivals.workerInvoiceNo,
        outputId: workerReturnOutputs.id,
        outputDenier: workerReturnOutputs.denier,
        lotNo: workerReturnOutputs.lotNo,
        colorId: workerReturnOutputs.colorId,
        netKg: workerReturnOutputs.netKg,
        gainKg: workerReturnOutputs.gainKg,
        qcStatus: workerReturnOutputs.qcStatus,
        matchingStatus: workerReturnOutputs.matchingStatus,
        recovered: workerReturnOutputs.recovered,
      })
      .from(workerReturnOutputs)
      .innerJoin(
        workerArrivals,
        eq(workerArrivals.id, workerReturnOutputs.arrivalId),
      )
      .where(
        and(
          eq(workerArrivals.companyId, companyId),
          lt(workerArrivals.date, endDateExclusive),
        ),
      )
      .orderBy(
        asc(workerArrivals.date),
        asc(workerReturnOutputs.position),
        asc(workerReturnOutputs.id),
      ),
    db
      .selectDistinct({ workerId: workerArrivals.workerId })
      .from(workerReturnOutputs)
      .innerJoin(
        workerArrivals,
        eq(workerArrivals.id, workerReturnOutputs.arrivalId),
      )
      .where(
        and(
          eq(workerArrivals.companyId, companyId),
          gte(workerArrivals.date, endDateExclusive),
        ),
      ),
    db
      .select({
        id: workerMonthlySettlements.id,
        companyId: workerMonthlySettlements.companyId,
        workerId: workerMonthlySettlements.workerId,
        month: workerMonthlySettlements.month,
        quality: workerMonthlySettlements.quality,
        colorId: workerMonthlySettlements.colorId,
        kind: workerMonthlySettlements.kind,
        kg: workerMonthlySettlements.kg,
        notes: workerMonthlySettlements.notes,
        status: workerMonthlySettlements.status,
        revision: workerMonthlySettlements.revision,
        createdBy: workerMonthlySettlements.createdBy,
        updatedBy: workerMonthlySettlements.updatedBy,
        createdAt: workerMonthlySettlements.createdAt,
        updatedAt: workerMonthlySettlements.updatedAt,
      })
      .from(workerMonthlySettlements)
      .where(eq(workerMonthlySettlements.companyId, companyId))
      .orderBy(
        desc(workerMonthlySettlements.updatedAt),
        asc(workerMonthlySettlements.id),
      ),
    db
      .select({
        workerId: workerMonthlyStatement.workerId,
        dyerReportNo: workerMonthlyStatement.dyerReportNo,
        dyerInvoiceNos: workerMonthlyStatement.dyerInvoiceNos,
        dyerOpeningKg: workerMonthlyStatement.dyerOpeningKg,
        dyerOutKg: workerMonthlyStatement.dyerOutKg,
        dyerReturnedKg: workerMonthlyStatement.dyerReturnedKg,
        dyerOilKg: workerMonthlyStatement.dyerOilKg,
        dyerGainKg: workerMonthlyStatement.dyerGainKg,
        dyerShortageKg: workerMonthlyStatement.dyerShortageKg,
        dyerClosingKg: workerMonthlyStatement.dyerClosingKg,
        notes: workerMonthlyStatement.notes,
        qualityFigures: workerMonthlyStatement.qualityFigures,
        updatedBy: workerMonthlyStatement.updatedBy,
        updatedAt: workerMonthlyStatement.updatedAt,
      })
      .from(workerMonthlyStatement)
      .where(
        and(
          eq(workerMonthlyStatement.companyId, companyId),
          eq(workerMonthlyStatement.month, month),
        ),
      ),
    db
      .select({
        sendId: workerSendBalances.sendId,
        receivedKnownNetKg: workerSendBalances.receivedKnownNetKg,
        unknownReturnCount: workerSendBalances.unknownReturnCount,
        settledMissingKnownNetKg: workerSendBalances.settledMissingKnownNetKg,
        unknownMissingSettlementCount:
          workerSendBalances.unknownMissingSettlementCount,
        closedAt: workerSendBalances.closedAt,
      })
      .from(workerSendBalances)
      .where(eq(workerSendBalances.companyId, companyId)),
  ]);

  if (!companyRows[0]) throw new JobWorkError("not_found");

  const partyById = new Map<string, ParsedParty>();
  for (const row of partyRows) {
    const tags = parseTags(row.tags);
    partyById.set(row.id, {
      id: row.id,
      name: row.name,
      shortCode: row.shortCode ?? "",
      city: row.city ?? "",
      gstin: row.gstin ?? "",
      isJobWorker: tags.some((tag) => tag.toLowerCase() === "job worker"),
    });
  }
  if (requestedWorkerId && !partyById.has(requestedWorkerId))
    throw new JobWorkError("not_found");

  const colorMap = new Map<string, ColorInfo>();
  for (const row of colorRows) {
    colorMap.set(row.id, {
      name: row.name,
      code: row.code ?? "",
      shadeSystem:
        row.shadeSystem === "raj_card" ||
        row.shadeSystem === "block_code" ||
        row.shadeSystem === "customer_name" ||
        row.shadeSystem === "lab_dip"
          ? row.shadeSystem
          : null,
    });
  }

  const sendById = new Map<string, ParsedSend>();
  const sendsByWorker = new Map<string, ParsedSend[]>();
  for (const row of sendRows) {
    const parsed = parseSendData(row);
    if (!parsed) continue;
    sendById.set(parsed.id, parsed);
    const list = sendsByWorker.get(parsed.workerId) ?? [];
    list.push(parsed);
    sendsByWorker.set(parsed.workerId, list);
  }

  const balanceBySendId = new Map<string, (typeof balanceRows)[number]>();
  for (const row of balanceRows) balanceBySendId.set(row.sendId, row);

  const statementByWorker = new Map<string, (typeof statementRows)[number]>();
  for (const row of statementRows) statementByWorker.set(row.workerId, row);

  const workerIdsWithActivity = new Set<string>();
  for (const row of partyById.values())
    if (row.isJobWorker) workerIdsWithActivity.add(row.id);
  for (const row of openingRows) workerIdsWithActivity.add(row.workerId);
  for (const row of sendById.values()) workerIdsWithActivity.add(row.workerId);
  // A worker whose only sends are at or after the month end still appears
  // with zero figures, under the same validity gate the send parse applies.
  for (const row of futureSendRows) {
    if (
      typeof row.date === "string" &&
      row.date &&
      typeof row.netKg === "number" &&
      Number.isFinite(row.netKg) &&
      row.netKg > 0
    )
      workerIdsWithActivity.add(row.workerId);
  }
  for (const row of arrivalRows) workerIdsWithActivity.add(row.workerId);
  for (const row of futureArrivalWorkerRows)
    workerIdsWithActivity.add(row.workerId);
  for (const row of settlementRows) workerIdsWithActivity.add(row.workerId);
  for (const row of statementRows) workerIdsWithActivity.add(row.workerId);
  if (requestedWorkerId) workerIdsWithActivity.add(requestedWorkerId);

  const arrivalPortionCount = new Map<string, number>();
  for (const row of arrivalRows)
    arrivalPortionCount.set(
      row.arrivalId,
      (arrivalPortionCount.get(row.arrivalId) ?? 0) + 1,
    );
  // A lone portion takes its arrival weight when the portion itself has
  // none, matching the quality ledger. A multi-portion arrival stays unknown.
  const effectiveNetKg = (row: (typeof arrivalRows)[number]): number | null =>
    row.netKg !== null
      ? row.netKg
      : (arrivalPortionCount.get(row.arrivalId) ?? 0) === 1 &&
          row.arrivalNetKg !== null &&
          row.arrivalNetKg > 0
        ? row.arrivalNetKg
        : null;

  const arrivalsByWorker = new Map<string, typeof arrivalRows>();
  for (const row of arrivalRows) {
    const list = arrivalsByWorker.get(row.workerId) ?? [];
    list.push(row);
    arrivalsByWorker.set(row.workerId, list);
  }

  const settlementsByWorker = new Map<
    string,
    Array<(typeof settlementRows)[number]>
  >();
  for (const row of settlementRows) {
    const list = settlementsByWorker.get(row.workerId) ?? [];
    list.push(row);
    settlementsByWorker.set(row.workerId, list);
  }

  const openingsByWorker = new Map<
    string,
    Array<{ quality: string; openingKg: number }>
  >();
  for (const row of openingRows) {
    const list = openingsByWorker.get(row.workerId) ?? [];
    list.push({ quality: row.quality, openingKg: row.openingKg });
    openingsByWorker.set(row.workerId, list);
  }

  const workerSummaries: StatementWorkerSummary[] = [];
  for (const workerId of workerIdsWithActivity) {
    const party = partyById.get(workerId);
    if (!party) continue;
    const workerOpenings = openingsByWorker.get(workerId) ?? [];
    const workerSends = sendsByWorker.get(workerId) ?? [];
    const partyArrivals = arrivalsByWorker.get(workerId) ?? [];
    const workerSettlements = settlementsByWorker.get(workerId) ?? [];
    const savedStatement = statementByWorker.get(workerId) ?? null;

    const priorOut = workerSends
      .filter((s) => s.date < startDate)
      .reduce((sum, s) => sum + s.netKg, 0);
    const priorReturned = partyArrivals
      .filter((r) => r.date < startDate && effectiveNetKg(r) !== null)
      .reduce((sum, r) => sum + (effectiveNetKg(r) ?? 0), 0);
    const priorGain = partyArrivals
      .filter((r) => r.date < startDate && r.gainKg !== null)
      .reduce((sum, r) => sum + (r.gainKg ?? 0), 0);
    const priorShortage = workerSettlements
      .filter(
        (s) =>
          s.status === "active" && s.month < month && s.kind === "shortage",
      )
      .reduce((sum, s) => sum + s.kg, 0);
    const priorSurplus = workerSettlements
      .filter(
        (s) => s.status === "active" && s.month < month && s.kind === "surplus",
      )
      .reduce((sum, s) => sum + s.kg, 0);
    const baseOpen = workerOpenings.reduce((sum, o) => sum + o.openingKg, 0);
    const openingKg = roundJobKg(
      baseOpen +
        priorOut +
        priorGain +
        priorSurplus -
        priorReturned -
        priorShortage,
    );

    const mSends = workerSends.filter(
      (s) => s.date >= startDate && s.date < endDateExclusive,
    );
    const mArrivals = partyArrivals.filter(
      (r) => r.date >= startDate && r.date < endDateExclusive,
    );
    const mSettlements = workerSettlements.filter(
      (s) => s.month === month && s.status === "active",
    );

    const outKg = roundJobKg(mSends.reduce((sum, s) => sum + s.netKg, 0));
    const returnedKg = roundJobKg(
      mArrivals.reduce((sum, r) => sum + (effectiveNetKg(r) ?? 0), 0),
    );
    const gainKg = roundJobKg(
      mArrivals.reduce((sum, r) => sum + (r.gainKg ?? 0), 0),
    );
    const shortageSettledKg = roundJobKg(
      mSettlements
        .filter((s) => s.kind === "shortage")
        .reduce((sum, s) => sum + s.kg, 0),
    );
    const surplusSettledKg = roundJobKg(
      mSettlements
        .filter((s) => s.kind === "surplus")
        .reduce((sum, s) => sum + s.kg, 0),
    );
    const closingKg = roundJobKg(
      openingKg +
        outKg +
        gainKg +
        surplusSettledKg -
        returnedKg -
        shortageSettledKg,
    );

    workerSummaries.push({
      workerId,
      workerName: party.name,
      shortCode: party.shortCode,
      city: party.city,
      openingKg,
      outKg,
      returnedKg,
      gainKg,
      shortageSettledKg,
      closingKg,
      sendCount: mSends.length,
      returnCount: mArrivals.length,
      settlementCount: mSettlements.length,
      hasDyerFigures: Boolean(savedStatement),
    });
  }

  workerSummaries.sort((a, b) => {
    const aActive =
      a.sendCount + a.returnCount + a.settlementCount > 0 || a.closingKg !== 0
        ? 0
        : 1;
    const bActive =
      b.sendCount + b.returnCount + b.settlementCount > 0 || b.closingKg !== 0
        ? 0
        : 1;
    return (
      aActive - bActive ||
      a.workerName.localeCompare(b.workerName, "en-IN", { numeric: true })
    );
  });

  const selectedWorkerId =
    requestedWorkerId ?? workerSummaries[0]?.workerId ?? null;
  if (!selectedWorkerId) {
    return {
      companyId,
      month,
      monthLabel,
      selectedWorkerId: null,
      workers: workerSummaries,
      statement: null,
    };
  }

  const selectedParty = partyById.get(selectedWorkerId);
  if (!selectedParty) throw new JobWorkError("not_found");

  // Settlement events do not depend on the return-source links below, so
  // start that read now and await it after the link loads finish.
  const settlementEventsPromise = db
    .select({
      id: workerMonthlySettlementEvents.id,
      settlementId: workerMonthlySettlementEvents.settlementId,
      month: workerMonthlySettlementEvents.month,
      quality: workerMonthlySettlementEvents.quality,
      kind: workerMonthlySettlementEvents.kind,
      settlementKind: workerMonthlySettlementEvents.settlementKind,
      kg: workerMonthlySettlementEvents.kg,
      notes: workerMonthlySettlementEvents.notes,
      userId: workerMonthlySettlementEvents.userId,
      userName: users.name,
      at: workerMonthlySettlementEvents.at,
    })
    .from(workerMonthlySettlementEvents)
    .leftJoin(users, eq(users.id, workerMonthlySettlementEvents.userId))
    .where(
      and(
        eq(workerMonthlySettlementEvents.companyId, companyId),
        eq(workerMonthlySettlementEvents.workerId, selectedWorkerId),
        eq(workerMonthlySettlementEvents.month, month),
      ),
    )
    .orderBy(
      desc(workerMonthlySettlementEvents.at),
      desc(workerMonthlySettlementEvents.id),
    )
    .limit(100);
  void settlementEventsPromise.catch(() => undefined);

  // Return-source links serve only the selected worker's statement rows.
  const selectedOutputIds = (arrivalsByWorker.get(selectedWorkerId) ?? []).map(
    (row) => row.outputId,
  );
  const linkRows: { outputId: string; sendId: string }[] = [];
  // Chunked so a long output history cannot exceed the placeholder limit.
  for (let index = 0; index < selectedOutputIds.length; index += 500) {
    const chunk = selectedOutputIds.slice(index, index + 500);
    const rows = await db
      .select({
        outputId: workerReturnSources.outputId,
        sendId: workerReturnSources.sendId,
      })
      .from(workerReturnSources)
      .where(inArray(workerReturnSources.outputId, chunk))
      .orderBy(
        asc(workerReturnSources.outputId),
        asc(workerReturnSources.sendId),
      );
    linkRows.push(...rows);
  }
  const linkedSendIdsByOutput = new Map<string, string[]>();
  for (const link of linkRows) {
    const list = linkedSendIdsByOutput.get(link.outputId) ?? [];
    list.push(link.sendId);
    linkedSendIdsByOutput.set(link.outputId, list);
  }
  // A return in or before the month can link to a send dated after the
  // month end, which the bounded send read above left out. Those sends
  // still name the return's quality and number, so fetch just the linked
  // ones the balance read did not already load. They join only the lookup
  // map, never the per-worker send lists the figures are summed from.
  const missingLinkedSendIds = [
    ...new Set(linkRows.map((link) => link.sendId)),
  ].filter((sendId) => !sendById.has(sendId));
  for (let index = 0; index < missingLinkedSendIds.length; index += 500) {
    const chunk = missingLinkedSendIds.slice(index, index + 500);
    const rows = await db
      .select(reconciliationSendFields)
      .from(jobSends)
      .leftJoin(batches, eq(batches.id, jobSends.sourceBatchId))
      .where(
        and(eq(jobSends.companyId, companyId), inArray(jobSends.id, chunk)),
      );
    for (const row of rows) {
      const parsed = parseSendData(row);
      if (parsed && !sendById.has(parsed.id)) sendById.set(parsed.id, parsed);
    }
  }
  const resolveOutputQuality = (
    outputDenier: string | null,
    outputId: string,
  ): string => {
    const direct = outputDenier?.trim() ?? "";
    if (direct) return reconciliationQualityLabel(direct);
    for (const sendId of linkedSendIdsByOutput.get(outputId) ?? []) {
      const send = sendById.get(sendId);
      if (send?.denier) return reconciliationQualityLabel(send.denier);
    }
    return "Unspecified";
  };

  const settlementEventRows = await settlementEventsPromise;

  const workerSends = sendsByWorker.get(selectedWorkerId) ?? [];
  const selectedArrivals = arrivalsByWorker.get(selectedWorkerId) ?? [];
  const workerSettlements = settlementsByWorker.get(selectedWorkerId) ?? [];
  const workerOpenings = openingsByWorker.get(selectedWorkerId) ?? [];

  const priorSends = workerSends
    .filter((s) => s.date < startDate)
    .map((s) => ({
      quality: reconciliationQualityLabel(s.denier),
      netKg: s.netKg,
    }));

  const priorReturns = selectedArrivals
    .filter((r) => r.date < startDate)
    .map((r) => ({
      quality: resolveOutputQuality(r.outputDenier, r.outputId),
      netKg: effectiveNetKg(r),
      gainKg: r.gainKg ?? null,
    }));

  const priorSettlements = workerSettlements
    .filter((s) => s.month < month)
    .map((s) => ({
      quality: reconciliationQualityLabel(s.quality),
      kind: (s.kind === "surplus" ? "surplus" : "shortage") as
        "shortage" | "surplus",
      kg: s.kg,
      status: (s.status === "reversed" ? "reversed" : "active") as
        "active" | "reversed",
    }));

  const monthSends: StatementSendRow[] = workerSends
    .filter((s) => s.date >= startDate && s.date < endDateExclusive)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.number.localeCompare(b.number, "en-IN", { numeric: true }),
    )
    .map((s) => {
      const balance = balanceBySendId.get(s.id);
      const quantities = resolveWorkerBalance({
        sentNetKg: s.netKg,
        receivedKnownNetKg: balance?.receivedKnownNetKg ?? 0,
        unknownReturnCount: balance?.unknownReturnCount ?? 0,
        settledMissingKnownNetKg: balance?.settledMissingKnownNetKg ?? 0,
        unknownMissingSettlementCount:
          balance?.unknownMissingSettlementCount ?? 0,
        closed: Boolean(balance?.closedAt),
      });
      return {
        id: s.id,
        number: s.number,
        date: s.date,
        quality: reconciliationQualityLabel(s.denier),
        denier: s.denier,
        lotNo: s.lotNo,
        material: s.material === "soft" ? "soft" : "raw",
        netKg: s.netKg,
        allowanceKg: s.allowanceKg,
        expectedReturnKg: roundJobKg(s.netKg + (s.allowanceKg ?? 0)),
        pendingKg: quantities.pendingKg ?? quantities.sentNetKg,
        closed: quantities.closed,
      };
    });

  const monthReturns: StatementReturnRow[] = selectedArrivals
    .filter((r) => r.date >= startDate && r.date < endDateExclusive)
    .map((r) => {
      const sendIds = linkedSendIdsByOutput.get(r.outputId) ?? [];
      return {
        arrivalId: r.arrivalId,
        outputId: r.outputId,
        date: r.date,
        challanNo: r.challanNo,
        workerInvoiceNo: r.workerInvoiceNo,
        quality: resolveOutputQuality(r.outputDenier, r.outputId),
        denier: r.outputDenier,
        lotNo: r.lotNo,
        colorId: r.colorId,
        shadeLabel: formatShadeLabel(r.colorId, colorMap),
        netKg: effectiveNetKg(r),
        gainKg: r.gainKg ?? null,
        qcStatus:
          r.qcStatus === "good" || r.qcStatus === "failed"
            ? r.qcStatus
            : "unchecked",
        matchingStatus:
          r.matchingStatus === "matched" ||
          r.matchingStatus === "partly_matched"
            ? r.matchingStatus
            : "needs_matching",
        recovered: r.recovered === 1,
        sendNumbers: sendIds
          .map((sendId) => sendById.get(sendId)?.number ?? "")
          .filter(Boolean),
      };
    });

  const monthSettlements: WorkerMonthlySettlementRecord[] = workerSettlements
    .filter((s) => s.month === month)
    .map((s) => mapSettlementRow(s, colorMap));

  const settlementEvents: WorkerMonthlySettlementEvent[] =
    settlementEventRows.map((event) => ({
      id: event.id,
      settlementId: event.settlementId,
      month: event.month,
      quality: event.quality,
      kind: event.kind === "reverse" ? "reverse" : "settle",
      settlementKind:
        event.settlementKind === "surplus" ? "surplus" : "shortage",
      kg: roundJobKg(event.kg),
      notes: event.notes,
      userId: event.userId,
      userName: event.userName ?? "Staff",
      at: event.at,
    }));

  const savedStatement = statementByWorker.get(selectedWorkerId);
  const statement = buildWorkerMonthlyStatement({
    companyId,
    workerId: selectedWorkerId,
    workerName: selectedParty.name,
    workerShortCode: selectedParty.shortCode,
    workerCity: selectedParty.city,
    workerGstin: selectedParty.gstin,
    month,
    baseOpenings: workerOpenings,
    priorSends,
    priorReturns,
    priorSettlements,
    monthSends,
    monthReturns,
    monthSettlements,
    settlementEvents,
    savedDyerComparison: savedStatement
      ? {
          dyerReportNo: savedStatement.dyerReportNo,
          dyerInvoiceNos: savedStatement.dyerInvoiceNos,
          dyerOpeningKg: savedStatement.dyerOpeningKg,
          dyerOutKg: savedStatement.dyerOutKg,
          dyerReturnedKg: savedStatement.dyerReturnedKg,
          dyerOilKg: savedStatement.dyerOilKg,
          dyerGainKg: savedStatement.dyerGainKg,
          dyerShortageKg: savedStatement.dyerShortageKg,
          dyerClosingKg: savedStatement.dyerClosingKg,
          notes: savedStatement.notes,
          qualityFigures: parseQualityFigures(savedStatement.qualityFigures),
          updatedBy: savedStatement.updatedBy,
          updatedAt: savedStatement.updatedAt,
        }
      : null,
  });

  return {
    companyId,
    month,
    monthLabel,
    selectedWorkerId,
    workers: workerSummaries,
    statement,
  };
}

export async function saveDyerStatementComparison(
  db: Database,
  input: DyerComparisonUpsertInput,
  auth: AuthContext,
  permission: WorkPermission,
) {
  const now = new Date().toISOString();
  const normalizedQualityFigures = input.qualityFigures.map((fig) => ({
    ...fig,
    quality: reconciliationQualityLabel(fig.quality),
  }));

  await businessTransaction(db, auth, permission, async (tx) => {
    await lockCompany(tx, input.companyId);
    await lockWorker(tx, input.workerId);
    const id = `${input.companyId}:${input.workerId}:${input.month}`;
    await tx
      .insert(workerMonthlyStatement)
      .values({
        id: crypto.randomUUID(),
        companyId: input.companyId,
        workerId: input.workerId,
        month: input.month,
        dyerReportNo: input.dyerReportNo ?? null,
        dyerInvoiceNos: input.dyerInvoiceNos ?? null,
        dyerOpeningKg: input.dyerOpeningKg,
        dyerOutKg: input.dyerOutKg,
        dyerReturnedKg: input.dyerReturnedKg,
        dyerOilKg: input.dyerOilKg,
        dyerGainKg: input.dyerGainKg,
        dyerShortageKg: input.dyerShortageKg,
        dyerClosingKg: input.dyerClosingKg,
        notes: input.notes ?? null,
        qualityFigures: JSON.stringify(normalizedQualityFigures),
        updatedBy: auth.userId,
        updatedAt: now,
      })
      .onDuplicateKeyUpdate({
        set: {
          dyerReportNo: input.dyerReportNo ?? null,
          dyerInvoiceNos: input.dyerInvoiceNos ?? null,
          dyerOpeningKg: input.dyerOpeningKg,
          dyerOutKg: input.dyerOutKg,
          dyerReturnedKg: input.dyerReturnedKg,
          dyerOilKg: input.dyerOilKg,
          dyerGainKg: input.dyerGainKg,
          dyerShortageKg: input.dyerShortageKg,
          dyerClosingKg: input.dyerClosingKg,
          notes: input.notes ?? null,
          qualityFigures: JSON.stringify(normalizedQualityFigures),
          updatedBy: auth.userId,
          updatedAt: now,
        },
      });
    void id;
  });

  const refreshed = await readMonthlyWorkerReconciliation(
    db,
    input.companyId,
    input.month,
    input.workerId,
  );
  if (!refreshed.statement) throw new JobWorkError("not_found");
  return { statement: refreshed.statement };
}

export async function changeWorkerMonthlySettlement(
  db: Database,
  input: WorkerMonthlySettlementAction,
  auth: AuthContext,
  operation: StockOperationReference,
): Promise<WorkerMonthlySettlementResult> {
  return businessTransaction(db, auth, "job_work.settle", async (tx) => {
    await lockCompany(tx, input.companyId);
    await lockWorker(tx, input.workerId);
    return executeStockOperation(
      tx,
      {
        userId: auth.userId,
        id: operation.id,
        createdAt: operation.createdAt,
        scope: WORKER_SHORTAGE_SETTLEMENT_SCOPE,
        payload: input,
      },
      workerMonthlySettlementResultSchema,
      async () => {
        const now = new Date().toISOString();
        const [actorRow] = await tx
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, auth.userId))
          .limit(1);
        const actorName = actorRow?.name ?? "Staff";

        const allColors = await tx
          .select({
            id: colors.id,
            name: colors.name,
            code: colors.code,
            shadeSystem: colors.shadeSystem,
          })
          .from(colors)
          .where(isNull(colors.deletedAt));
        const colorMap = new Map<string, ColorInfo>();
        for (const c of allColors) {
          colorMap.set(c.id, {
            name: c.name,
            code: c.code ?? "",
            shadeSystem:
              c.shadeSystem === "raj_card" ||
              c.shadeSystem === "block_code" ||
              c.shadeSystem === "customer_name" ||
              c.shadeSystem === "lab_dip"
                ? c.shadeSystem
                : null,
          });
        }

        if (input.kind === "settle") {
          const [existing] = await tx
            .select({ id: workerMonthlySettlements.id })
            .from(workerMonthlySettlements)
            .where(eq(workerMonthlySettlements.id, input.id))
            .limit(1)
            .for("update");
          if (existing) throw new JobWorkError("job_work_conflict");
          if (input.colorId && !colorMap.has(input.colorId))
            throw new JobWorkError("not_found");

          const quality = reconciliationQualityLabel(input.quality);
          const settlementRow: typeof workerMonthlySettlements.$inferInsert = {
            id: input.id,
            companyId: input.companyId,
            workerId: input.workerId,
            month: input.month,
            quality,
            colorId: input.colorId ?? null,
            kind: input.settlementKind,
            kg: roundJobKg(input.kg),
            notes: input.notes ?? null,
            status: "active",
            revision: 1,
            createdBy: auth.userId,
            updatedBy: auth.userId,
            createdAt: now,
            updatedAt: now,
          };
          await tx.insert(workerMonthlySettlements).values(settlementRow);

          const eventId = crypto.randomUUID();
          await tx.insert(workerMonthlySettlementEvents).values({
            id: eventId,
            companyId: input.companyId,
            workerId: input.workerId,
            settlementId: input.id,
            month: input.month,
            quality,
            kind: "settle",
            settlementKind: input.settlementKind,
            kg: settlementRow.kg,
            notes: input.notes ?? null,
            userId: auth.userId,
            operationId: operation.id,
            at: now,
          });

          const settlement: WorkerMonthlySettlementRecord = {
            id: settlementRow.id,
            companyId: settlementRow.companyId,
            workerId: settlementRow.workerId,
            month: settlementRow.month,
            quality: settlementRow.quality,
            colorId: settlementRow.colorId ?? null,
            shadeLabel: formatShadeLabel(
              settlementRow.colorId ?? null,
              colorMap,
            ),
            kind: settlementRow.kind as "shortage" | "surplus",
            kg: settlementRow.kg,
            notes: settlementRow.notes ?? null,
            status: "active",
            revision: 1,
            createdBy: auth.userId,
            updatedBy: auth.userId,
            createdAt: now,
            updatedAt: now,
          };
          const event: WorkerMonthlySettlementEvent = {
            id: eventId,
            settlementId: settlement.id,
            month: settlement.month,
            quality: settlement.quality,
            kind: "settle",
            settlementKind: settlement.kind,
            kg: settlement.kg,
            notes: settlement.notes,
            userId: auth.userId,
            userName: actorName,
            at: now,
          };
          return { operationId: operation.id, settlement, event };
        }

        const [current] = await tx
          .select()
          .from(workerMonthlySettlements)
          .where(
            and(
              eq(workerMonthlySettlements.id, input.settlementId),
              eq(workerMonthlySettlements.companyId, input.companyId),
              eq(workerMonthlySettlements.workerId, input.workerId),
            ),
          )
          .limit(1)
          .for("update");
        if (!current) throw new JobWorkError("not_found");
        if (
          current.status !== "active" ||
          current.revision !== input.expectedRevision
        )
          throw new JobWorkError("job_work_conflict");

        const nextRevision = current.revision + 1;
        await tx
          .update(workerMonthlySettlements)
          .set({
            status: "reversed",
            revision: nextRevision,
            notes: input.notes,
            updatedBy: auth.userId,
            updatedAt: now,
          })
          .where(
            and(
              eq(workerMonthlySettlements.id, current.id),
              eq(workerMonthlySettlements.revision, current.revision),
            ),
          );

        const eventId = crypto.randomUUID();
        const settlementKind =
          current.kind === "surplus" ? "surplus" : "shortage";
        await tx.insert(workerMonthlySettlementEvents).values({
          id: eventId,
          companyId: input.companyId,
          workerId: input.workerId,
          settlementId: current.id,
          month: current.month,
          quality: current.quality,
          kind: "reverse",
          settlementKind,
          kg: roundJobKg(current.kg),
          notes: input.notes,
          userId: auth.userId,
          operationId: operation.id,
          at: now,
        });

        const updatedRow = {
          ...current,
          status: "reversed",
          revision: nextRevision,
          notes: input.notes,
          updatedBy: auth.userId,
          updatedAt: now,
        };
        const settlement = mapSettlementRow(updatedRow, colorMap);
        const event: WorkerMonthlySettlementEvent = {
          id: eventId,
          settlementId: current.id,
          month: current.month,
          quality: current.quality,
          kind: "reverse",
          settlementKind,
          kg: settlement.kg,
          notes: input.notes,
          userId: auth.userId,
          userName: actorName,
          at: now,
        };
        return { operationId: operation.id, settlement, event };
      },
    );
  });
}
