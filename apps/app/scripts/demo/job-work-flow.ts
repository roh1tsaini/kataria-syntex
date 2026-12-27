/**
 * In-memory demo API for the new Job Work flow, Order rows register, and
 * Tracker. Mirrors apps/app/src/server/modules/job-work-flow.ts identically.
 */
import { Hono, type Context } from "hono";
import { iso, object } from "zod";
import {
  DC_BOX_COUNTER,
  JW_BOX_COUNTER,
  LOT_COUNTER,
  NO_CHALLAN_LABEL,
  computeLotState,
  computeLotTotals,
  computeOrderRowProgress,
  computeOrderRowStage,
  computeReturnOutcome,
  computeWeightDiffKg,
  orderRowNeeds,
  recalculateLotAfterReturnChange,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import {
  jobWorkBulkReturnSchema,
  jobWorkLotAssignSchema,
  jobWorkLotCursorSchema,
  jobWorkLotsQuerySchema,
  jobWorkRecordSchema,
  jobWorkRecordsQuerySchema,
  jobWorkRejectRemoveSchema,
  jobWorkReturnCreateSchema,
  jobWorkReturnUpdateSchema,
  jobWorkSaveSchema,
  orderRowCursorSchema,
  orderRowRegisterQuerySchema,
  pastConesQuerySchema,
  trackerCursorSchema,
  trackerQuerySchema,
  type JobWorkLotRecord,
  type JobWorkLotStateRecord,
  type JobWorkRecord,
  type JobWorkRejectItem,
  type JobWorkReturnRecord,
  type JobWorkWorkerSummary,
  type OrderRowItem,
  type TrackerEntry,
  type TrackerTotals,
} from "@kataria-syntex/shared/job-work-flow";
import {
  operationCursorSchema,
  operationDeleteSchema,
  operationIdSchema,
  operationRequestResultSchema,
} from "@kataria-syntex/shared/challan";
import {
  JOB_WORK_SERIES,
  challanRowWeights,
  formatOperationNumber,
} from "@kataria-syntex/shared/challan-core";
import {
  deriveOrderStatus,
  formatOrderNumber,
} from "@kataria-syntex/shared/orders-core";
import type { OrderLinkedRecord } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import type { SearchHit } from "@kataria-syntex/shared/search-core";
import { fmtDay, fmtKg } from "@kataria-syntex/shared/format";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import { roundKg } from "@kataria-syntex/shared/weight";
import {
  REGISTER_BATCH,
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";
import type { createDemoRecords } from "./content/records.ts";

const DAY = 86_400_000;
const MAX_SEQUENCE = 2_147_483_647;
const companyQuery = object({ company: operationIdSchema });
const datedCompanyQuery = companyQuery.extend({ date: iso.date().optional() });

type DemoLot = {
  id: string;
  recordId: string;
  companyId: string;
  position: number;
  lotNo: string;
  denier: string;
  colorId: string | null;
  jobWorkerId: string;
  date: string;
  sentCones: number | null;
  sentKg: number | null;
  isRedye: boolean;
  closedAt: string | null;
  lostCones: number;
  lostKg: number;
  rejectsRemovedCones: number;
  updatedAt: string;
  deletedAt: string | null;
  allocations: { orderId: string; orderLineId: string; cones: number | null }[];
  redyeOf: { sourceLotId: string; cones: number }[];
};

type DemoReturn = {
  id: string;
  lotId: string;
  companyId: string;
  date: string;
  cones: number | null;
  kg: number | null;
  rejectedCones: number;
  rejectedKg: number;
  note: string;
  createdBy: string;
  createdAt: string;
};

type DemoDeliveryLine = {
  id: string;
  recordId: string;
  companyId: string;
  orderId: string | null;
  orderLineId: string | null;
  lotId: string | null;
  cones: number | null;
  netKg: number;
  deletedAt: string | null;
};

type DemoFlowRecord = {
  record: JobWorkRecord;
  deletedAt: string | null;
};

type OrdersAccess = {
  allActiveOrders: (companyId: string) => OrderRecord[];
  findOrder: (id: string) => OrderRecord | null;
  syncOrderStatus: (orderId: string, now: string) => void;
};

class DemoFlowError extends Error {
  constructor(
    public code: string,
    public status: 400 | 404 | 409 = 409,
  ) {
    super(code);
  }
}

export function createDemoJobWorkFlow(
  data: ReturnType<typeof createDemoRecords>,
  getOrders: () => OrdersAccess,
  consumeDraft?: (
    companyId: string,
    draftId: string,
    commit?: boolean,
  ) => boolean,
) {
  const counters = new Map<string, number>();
  const counterKey = (company: string, series: string) =>
    `${company}|${series}`;
  const peekCounter = (company: string, series: string) =>
    counters.get(counterKey(company, series)) ?? 1;
  const takeCounter = (company: string, series: string) => {
    const next = peekCounter(company, series);
    if (next + 1 > MAX_SEQUENCE) {
      throw new DemoFlowError("operation_number_unavailable", 409);
    }
    counters.set(counterKey(company, series), next + 1);
    return next;
  };
  const bumpCounterPast = (company: string, series: string, raw: string) => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return;
    const parsed = Number(trimmed);
    if (
      !Number.isSafeInteger(parsed) ||
      parsed <= 0 ||
      parsed >= MAX_SEQUENCE
    ) {
      return;
    }
    const key = counterKey(company, series);
    counters.set(key, Math.max(counters.get(key) ?? 1, parsed + 1));
  };

  const records = new Map<string, DemoFlowRecord>();
  const lots = new Map<string, DemoLot>();
  const returns = new Map<string, DemoReturn>();
  const deliveryLines = new Map<string, DemoDeliveryLine>();
  const savedOps = new Map<
    string,
    { createdAt: string; payload: string; id: string }
  >();

  const colorName = (colorId: string | null): string => {
    if (!colorId) return "";
    const found = data.masters.find(
      (m) => m.kind === "color" && m.id === colorId,
    );
    return found?.name ?? "";
  };
  const partyName = (partyId: string): string => {
    const found = data.masters.find(
      (m) => m.kind === "party" && m.id === partyId,
    );
    return found?.name ?? "";
  };

  function lotReturns(lotId: string): DemoReturn[] {
    return [...returns.values()]
      .filter((r) => r.lotId === lotId)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  function redyedFrom(lotId: string, excludeTargetLotId?: string): number {
    let total = 0;
    for (const lot of lots.values()) {
      if (lot.deletedAt !== null) continue;
      if (excludeTargetLotId && lot.id === excludeTargetLotId) continue;
      for (const ref of lot.redyeOf) {
        if (ref.sourceLotId === lotId) total += ref.cones;
      }
    }
    return total;
  }

  function hydrateLot(
    lot: DemoLot,
    includeReturns = false,
  ): JobWorkLotStateRecord {
    const rets = lotReturns(lot.id);
    const redyed = redyedFrom(lot.id);
    const computed = computeLotState(
      {
        sentCones: lot.sentCones,
        sentKg: lot.sentKg,
        closedAt: lot.closedAt,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
        rejectsRemovedCones: lot.rejectsRemovedCones,
      },
      rets,
      redyed,
    );
    const rec = records.get(lot.recordId)?.record;
    const ordersApi = getOrders();
    const out: JobWorkLotStateRecord = {
      id: lot.id,
      recordId: lot.recordId,
      challanNo: rec?.challanNo ?? null,
      makeChallan: rec?.makeChallan ?? true,
      position: lot.position,
      lotNo: lot.lotNo,
      denier: lot.denier,
      colorId: lot.colorId,
      colorLabel: colorName(lot.colorId),
      jobWorkerId: lot.jobWorkerId,
      jobWorkerName: partyName(lot.jobWorkerId),
      date: lot.date,
      sentCones: lot.sentCones,
      sentKg: lot.sentKg,
      isRedye: lot.isRedye,
      closedAt: lot.closedAt,
      lostCones: lot.lostCones,
      lostKg: lot.lostKg,
      rejectsRemovedCones: lot.rejectsRemovedCones,
      state: computed.state,
      counted: computed.counted,
      hasReturn: computed.hasReturn,
      returnedCones: computed.returnedCones,
      returnedKg: computed.returnedKg,
      goodCones: computed.goodCones,
      goodKg: computed.goodKg,
      rejectedCones: computed.rejectedCones,
      rejectedKg: computed.rejectedKg,
      pendingCones: computed.pendingCones,
      pendingKg: computed.pendingKg,
      availableRejectsCones: computed.availableRejectsCones,
      weightDiffKg: computed.weightDiffKg,
      redyedFromCones: redyed,
      allocations: lot.allocations.map((alloc) => {
        const order = ordersApi.findOrder(alloc.orderId);
        return {
          orderId: alloc.orderId,
          orderLineId: alloc.orderLineId,
          orderNo: order ? formatOrderNumber(order.number) : "",
          partyName: order?.partyName ?? "",
          cones: alloc.cones,
        };
      }),
      redyeOf: lot.redyeOf.map((ref) => ({
        lotId: ref.sourceLotId,
        lotNo: lots.get(ref.sourceLotId)?.lotNo ?? "",
        cones: ref.cones,
      })),
    };
    if (includeReturns) {
      out.returns = rets.map((r) => ({
        id: r.id,
        lotId: r.lotId,
        date: r.date,
        cones: r.cones,
        kg: r.kg,
        rejectedCones: r.rejectedCones,
        rejectedKg: r.rejectedKg,
        note: r.note,
        createdBy: r.createdBy,
        createdAt: r.createdAt,
      }));
    }
    return out;
  }

  function lotIsInUse(lotId: string): boolean {
    if (lotReturns(lotId).length > 0) return true;
    if (redyedFrom(lotId) > 0) return true;
    for (const del of deliveryLines.values()) {
      if (del.deletedAt === null && del.lotId === lotId) return true;
    }
    return false;
  }

  function recordTotals(savedLots: readonly JobWorkLotRecord[]) {
    let totalBoxes = 0;
    let hasCones = false;
    let totalCones = 0;
    let hasGross = false;
    let totalGross = 0;
    let totalLess = 0;
    let totalNet = 0;
    for (const lot of savedLots) {
      totalBoxes += lot.boxes.length;
      for (const box of lot.boxes) {
        if (box.cones && Number(box.cones) > 0) {
          hasCones = true;
          totalCones += Number(box.cones);
        }
        if (box.grossKg) {
          hasGross = true;
          const gross = Number(box.grossKg);
          const tare = box.tareKg ? Number(box.tareKg) : 0;
          totalGross += gross;
          totalLess += tare;
          totalNet += gross - tare;
        }
      }
    }
    return {
      totalLots: savedLots.length,
      totalBoxes,
      totalCones: hasCones ? Math.round(totalCones) : null,
      totalGrossKg: hasGross ? roundKg(totalGross) : null,
      totalLessKg: hasGross ? roundKg(totalLess) : null,
      totalNetKg: hasGross ? roundKg(totalNet) : null,
    };
  }

  function saveRecord(
    rawInput: unknown,
    id: string | null,
    opRef?: { id: string; createdAt: string } | null,
  ): { id: string } {
    const parsed = jobWorkSaveSchema.safeParse(rawInput);
    if (!parsed.success) throw new DemoFlowError("invalid_request", 400);
    const input = parsed.data;
    if ((id === null) !== (input.revision === null)) {
      throw new DemoFlowError("invalid_request", 400);
    }
    const draftId = input.draftId ?? null;
    if (draftId && id !== null) {
      throw new DemoFlowError("invalid_request", 400);
    }
    if (opRef) {
      const payload = JSON.stringify({ id, input });
      const prev = savedOps.get(opRef.id);
      if (prev) {
        if (prev.payload !== payload) {
          throw new DemoFlowError("operation_conflict", 409);
        }
        return { id: prev.id };
      }
    }
    const fields = input.fields;
    const companyId = fields.companyId;
    if (!data.companies.some((c) => c.id === companyId)) {
      throw new DemoFlowError("not_found", 404);
    }
    if (draftId && consumeDraft && !consumeDraft(companyId, draftId, false)) {
      throw new DemoFlowError("not_found", 404);
    }
    const existingEntry = id ? records.get(id) : undefined;
    if (id && (!existingEntry || existingEntry.deletedAt !== null)) {
      throw new DemoFlowError("not_found", 404);
    }
    if (
      existingEntry &&
      existingEntry.record.companyId === companyId &&
      existingEntry.record.revision !== input.revision
    ) {
      throw new DemoFlowError("operation_revision_changed", 409);
    }
    const previous = existingEntry?.record ?? null;
    const worker = data.masters.find(
      (m) => m.kind === "party" && m.id === fields.jobWorkerId,
    );
    if (!worker || worker.kind !== "party") {
      throw new DemoFlowError("invalid_request", 400);
    }
    let deliveryLocationLabel = "";
    if (fields.deliveryLocationId) {
      const loc = worker.locations.find(
        (l) => l.id === fields.deliveryLocationId,
      );
      if (loc) {
        deliveryLocationLabel = loc.address;
      } else if (
        previous &&
        previous.jobWorkerId === fields.jobWorkerId &&
        previous.deliveryLocationId === fields.deliveryLocationId
      ) {
        deliveryLocationLabel = previous.deliveryLocationLabel;
      } else {
        throw new DemoFlowError("invalid_request", 400);
      }
    }

    const recordId = id ?? crypto.randomUUID();
    const now = new Date().toISOString();
    const existingLots = previous
      ? [...lots.values()].filter(
          (l) => l.recordId === recordId && l.deletedAt === null,
        )
      : [];
    const existingById = new Map(existingLots.map((l) => [l.id, l]));
    const ordersApi = getOrders();

    // Check typed + auto numbers and validate allocations.
    const savedLots: JobWorkLotRecord[] = [];
    for (const lot of fields.lots) {
      const lotId =
        lot.id && existingById.has(lot.id) ? lot.id : crypto.randomUUID();
      if (lot.colorId) {
        const col = data.masters.find(
          (m) => m.kind === "color" && m.id === lot.colorId,
        );
        if (!col) throw new DemoFlowError("invalid_request", 400);
      }
      let lotNo = lot.lotNo.trim();
      if (!lotNo) {
        lotNo = String(takeCounter(companyId, LOT_COUNTER));
      } else {
        bumpCounterPast(companyId, LOT_COUNTER, lotNo);
      }
      const boxes = lot.boxes.map((box) => {
        let boxNo = box.boxNo.trim();
        if (!boxNo) {
          boxNo = String(takeCounter(companyId, JW_BOX_COUNTER));
        } else {
          bumpCounterPast(companyId, JW_BOX_COUNTER, boxNo);
        }
        return { ...box, boxNo };
      });
      const resolvedAllocs = lot.allocations.map((alloc) => {
        const order = ordersApi.findOrder(alloc.orderId);
        if (!order || order.companyId !== companyId) {
          throw new DemoFlowError("invalid_request", 400);
        }
        if (!order.lines.some((line) => line.id === alloc.orderLineId)) {
          throw new DemoFlowError("invalid_request", 400);
        }
        return {
          orderId: order.id,
          orderLineId: alloc.orderLineId,
          orderNo: formatOrderNumber(order.number),
          partyName: order.partyName,
          cones: alloc.cones,
        };
      });
      const { sentCones, sentKg } = computeLotTotals(boxes);
      savedLots.push({
        key: lot.key,
        id: lotId,
        lotNo,
        denier: lot.denier.trim(),
        colorId: lot.colorId,
        colorLabel: lot.colorId
          ? lot.colorLabel.trim() || colorName(lot.colorId)
          : "",
        allocations: resolvedAllocs,
        redyeOf: lot.redyeOf,
        boxes,
        isRedye: lot.redyeOf.length > 0,
        sentCones,
        sentKg,
      });
    }

    // Lot number uniqueness within firm.
    const seenNos = new Set<string>();
    for (const lot of savedLots) {
      const key = lot.lotNo.trim().toLowerCase();
      if (seenNos.has(key)) throw new DemoFlowError("lot_number_taken", 409);
      seenNos.add(key);
      for (const other of lots.values()) {
        if (other.companyId !== companyId || other.deletedAt !== null) continue;
        if (previous && other.recordId === recordId) continue;
        if (other.lotNo.trim().toLowerCase() === key) {
          throw new DemoFlowError("lot_number_taken", 409);
        }
      }
    }

    // Edit safety: cannot drop in-use lot or reduce cones below returned.
    const keptIds = new Set(savedLots.map((l) => l.id));
    for (const old of existingLots) {
      if (!keptIds.has(old.id) && lotIsInUse(old.id)) {
        throw new DemoFlowError("lot_in_use", 409);
      }
    }
    for (const lot of savedLots) {
      const retCones = lotReturns(lot.id).reduce(
        (sum, r) => sum + (r.cones ?? 0),
        0,
      );
      if (retCones > 0 && lot.sentCones !== null && lot.sentCones < retCones) {
        throw new DemoFlowError("lot_in_use", 409);
      }
    }

    // Check reject availability for redyeOf.
    for (const lot of savedLots) {
      const reqBySource = new Map<string, number>();
      for (const ref of lot.redyeOf) {
        reqBySource.set(
          ref.lotId,
          (reqBySource.get(ref.lotId) ?? 0) + ref.cones,
        );
      }
      for (const [sourceId, requested] of reqBySource) {
        const source = lots.get(sourceId);
        if (
          !source ||
          source.companyId !== companyId ||
          source.deletedAt !== null
        ) {
          throw new DemoFlowError("rejects_changed", 409);
        }
        const rejected = lotReturns(sourceId).reduce(
          (sum, r) => sum + r.rejectedCones,
          0,
        );
        const used = redyedFrom(sourceId, lot.id);
        const avail = Math.max(0, rejected - used - source.rejectsRemovedCones);
        if (requested > avail) {
          throw new DemoFlowError("rejects_changed", 409);
        }
      }
      lot.redyeOf = lot.redyeOf.map((ref) => ({
        ...ref,
        lotNo: lots.get(ref.lotId)?.lotNo ?? ref.lotNo,
      }));
    }

    let challanNo: string | null = previous?.challanNo ?? null;
    if (!fields.makeChallan) {
      challanNo = null;
    } else if (!challanNo) {
      const num = takeCounter(companyId, JOB_WORK_SERIES.send);
      challanNo = formatOperationNumber(JOB_WORK_SERIES.send, num);
    }

    const record: JobWorkRecord = jobWorkRecordSchema.parse({
      companyId,
      date: fields.date,
      jobWorkerId: fields.jobWorkerId,
      jobWorkerName: worker.name,
      deliveryLocationId: fields.deliveryLocationId,
      deliveryLocationLabel,
      remarks: fields.remarks,
      makeChallan: fields.makeChallan,
      id: recordId,
      revision: (previous?.revision ?? 0) + 1,
      updatedAt: now,
      challanNo,
      financialYear: previous?.financialYear || financialYearLabel(fields.date),
      reason: input.reason.trim(),
      lots: savedLots,
      ...recordTotals(savedLots),
    });

    records.set(recordId, { record, deletedAt: null });
    for (const old of existingLots) {
      if (!keptIds.has(old.id)) lots.delete(old.id);
    }
    savedLots.forEach((lot, position) => {
      const old = existingById.get(lot.id);
      const mergedRedyes = new Map<string, number>();
      for (const ref of lot.redyeOf) {
        mergedRedyes.set(
          ref.lotId,
          (mergedRedyes.get(ref.lotId) ?? 0) + ref.cones,
        );
      }
      lots.set(lot.id, {
        id: lot.id,
        recordId,
        companyId,
        position,
        lotNo: lot.lotNo,
        denier: lot.denier,
        colorId: lot.colorId,
        jobWorkerId: fields.jobWorkerId,
        date: fields.date,
        sentCones: lot.sentCones,
        sentKg: lot.sentKg,
        isRedye: lot.isRedye,
        closedAt: old?.closedAt ?? null,
        lostCones: old?.lostCones ?? 0,
        lostKg: old?.lostKg ?? 0,
        rejectsRemovedCones: old?.rejectsRemovedCones ?? 0,
        updatedAt: now,
        deletedAt: null,
        allocations: lot.allocations.map((alloc) => ({
          orderId: alloc.orderId,
          orderLineId: alloc.orderLineId,
          cones: alloc.cones,
        })),
        redyeOf: [...mergedRedyes.entries()].map(([sourceLotId, cones]) => ({
          sourceLotId,
          cones,
        })),
      });
    });

    if (draftId && consumeDraft && !consumeDraft(companyId, draftId)) {
      throw new DemoFlowError("not_found", 404);
    }
    if (opRef) {
      savedOps.set(opRef.id, {
        createdAt: opRef.createdAt,
        payload: JSON.stringify({ id, input }),
        id: recordId,
      });
    }
    return { id: recordId };
  }

  function recordReturn(
    companyId: string,
    lotId: string,
    input: {
      date: string;
      cones?: number | null;
      kg?: number | null;
      rejectedCones?: number;
      rejectedKg?: number;
      note?: string;
      rest?: "close" | "pending" | "lost";
    },
  ): { return: JobWorkReturnRecord; lot: JobWorkLotStateRecord } {
    const lot = lots.get(lotId);
    if (!lot || lot.companyId !== companyId || lot.deletedAt !== null) {
      throw new DemoFlowError("not_found", 404);
    }
    const existing = lotReturns(lotId);
    const now = new Date().toISOString();
    const cones = input.cones ?? null;
    const kg = input.kg ?? null;
    const outcome = computeReturnOutcome(
      lot,
      existing,
      { cones, kg, rest: input.rest ?? "pending" },
      now,
    );
    const ret: DemoReturn = {
      id: crypto.randomUUID(),
      lotId,
      companyId,
      date: input.date,
      cones,
      kg,
      rejectedCones: input.rejectedCones ?? 0,
      rejectedKg: input.rejectedKg ?? 0,
      note: input.note ?? "",
      createdBy: data.user.id,
      createdAt: now,
    };
    returns.set(ret.id, ret);
    lot.closedAt = outcome.closedAt;
    lot.lostCones = outcome.lostCones;
    lot.lostKg = outcome.lostKg;
    lot.updatedAt = now;
    return {
      return: {
        id: ret.id,
        lotId: ret.lotId,
        date: ret.date,
        cones: ret.cones,
        kg: ret.kg,
        rejectedCones: ret.rejectedCones,
        rejectedKg: ret.rejectedKg,
        note: ret.note,
        createdBy: ret.createdBy,
        createdAt: ret.createdAt,
      },
      lot: hydrateLot(lot, true),
    };
  }

  function syncDeliveryChallan(
    companyId: string,
    recordId: string,
    rows: readonly {
      orderId: string | null;
      orderLineId: string | null;
      lotId: string | null;
      cones: string;
      grossKg: string;
      baseTareKg?: string;
      lessKg: string | null;
      bags: string;
    }[],
    tareItems: Parameters<typeof challanRowWeights>[1],
    finishLineIds: readonly string[],
    now: string,
  ) {
    for (const [key, del] of deliveryLines) {
      if (del.recordId === recordId) deliveryLines.delete(key);
    }
    for (const row of rows) {
      const weights = challanRowWeights(
        {
          cones: row.cones,
          grossKg: row.grossKg,
          baseTareKg: row.baseTareKg ?? "",
          lessKg: row.lessKg,
        },
        tareItems,
      );
      const id = crypto.randomUUID();
      deliveryLines.set(id, {
        id,
        recordId,
        companyId,
        orderId: row.orderId,
        orderLineId: row.orderLineId,
        lotId: row.lotId,
        cones: row.cones ? Number(row.cones) : null,
        netKg: weights.netKg,
        deletedAt: null,
      });
    }
    syncFinishedLines(companyId, recordId, finishLineIds, now);
  }

  function syncFinishedLines(
    companyId: string,
    challanId: string,
    finishLineIds: readonly string[],
    now: string,
  ) {
    const ordersApi = getOrders();
    const nextSet = new Set(finishLineIds);
    const affectedOrders = new Set<string>();
    for (const order of ordersApi.allActiveOrders(companyId)) {
      for (const line of order.lines) {
        if (line.finishedBy === challanId && !nextSet.has(line.id)) {
          line.status = "open";
          line.finishedBy = null;
          line.statusChangedAt = now;
          affectedOrders.add(order.id);
        } else if (nextSet.has(line.id) && line.status !== "cancelled") {
          line.status = "completed";
          line.finishedBy = challanId;
          line.statusChangedAt = now;
          affectedOrders.add(order.id);
        }
      }
    }
    for (const orderId of affectedOrders) {
      ordersApi.syncOrderStatus(orderId, now);
    }
  }

  function setDeliveryLinesDeleted(recordId: string, deletedAt: string | null) {
    for (const del of deliveryLines.values()) {
      if (del.recordId === recordId) del.deletedAt = deletedAt;
    }
  }

  function reopenFinishedBy(companyId: string, challanId: string, now: string) {
    syncFinishedLines(companyId, challanId, [], now);
  }

  function lineProgress(
    companyId: string,
    lineId: string,
    status: string,
    targetCones: number | null,
    targetKg: number | null,
  ): OrderRowProgress {
    const lineLots = [...lots.values()].filter(
      (lot) =>
        lot.companyId === companyId &&
        lot.deletedAt === null &&
        lot.allocations.some((alloc) => alloc.orderLineId === lineId),
    );
    const lineDeliveries = [...deliveryLines.values()].filter(
      (del) =>
        del.companyId === companyId &&
        del.deletedAt === null &&
        del.orderLineId === lineId,
    );
    return computeOrderRowProgress(lineId, {
      orderedCones: targetCones,
      orderedKg: targetKg,
      status,
      lots: lineLots.map((lot) => ({
        id: lot.id,
        sentCones: lot.sentCones,
        sentKg: lot.sentKg,
        isRedye: lot.isRedye,
        closedAt: lot.closedAt,
        lostCones: lot.lostCones,
        lostKg: lot.lostKg,
        rejectsRemovedCones: lot.rejectsRemovedCones,
        redyedFromCones: redyedFrom(lot.id),
        returns: lotReturns(lot.id),
        allocations: lot.allocations,
      })),
      deliveries: lineDeliveries.map((del) => ({
        cones: del.cones,
        netKg: del.netKg,
      })),
    });
  }

  function deliveryTotalsForOrder(companyId: string, orderId: string) {
    let cones = 0;
    let netKg = 0;
    const recordIds = new Set<string>();
    for (const del of deliveryLines.values()) {
      if (
        del.companyId === companyId &&
        del.deletedAt === null &&
        del.orderId === orderId
      ) {
        cones += del.cones ?? 0;
        netKg += del.netKg;
        recordIds.add(del.recordId);
      }
    }
    return { cones: Math.round(cones), netKg: roundKg(netKg), recordIds };
  }

  function getLotNo(companyId: string, lotId: string): string | null {
    const lot = lots.get(lotId);
    if (!lot || lot.companyId !== companyId || lot.deletedAt !== null) {
      return null;
    }
    return lot.lotNo;
  }

  function recycleItems(companyId: string): RecycleItem[] {
    const items: RecycleItem[] = [];
    const compName =
      data.companies.find((c) => c.id === companyId)?.name ?? null;
    for (const { record, deletedAt } of records.values()) {
      if (!deletedAt || record.companyId !== companyId) continue;
      const titleNo = record.challanNo ?? NO_CHALLAN_LABEL;
      const kgText =
        record.totalNetKg !== null ? ` · ${fmtKg(record.totalNetKg)} kg` : "";
      items.push({
        entity: "job_work",
        id: record.id,
        title: `${titleNo} · ${record.jobWorkerName}`,
        description: `${fmtDay(record.date)}${kgText}`,
        companyName: compName,
        deletedAt,
        purgeAt: new Date(Date.parse(deletedAt) + 30 * DAY).toISOString(),
      });
    }
    return items;
  }

  function restoreRecord(id: string, companyId: string): boolean {
    const entry = records.get(id);
    if (!entry || !entry.deletedAt || entry.record.companyId !== companyId) {
      return false;
    }
    const recLots = [...lots.values()].filter((l) => l.recordId === id);
    for (const lot of recLots) {
      const key = lot.lotNo.trim().toLowerCase();
      for (const other of lots.values()) {
        if (other.companyId !== companyId || other.deletedAt !== null) continue;
        if (other.recordId === id) continue;
        if (other.lotNo.trim().toLowerCase() === key) {
          throw new DemoFlowError("lot_number_taken", 409);
        }
      }
    }
    entry.deletedAt = null;
    for (const lot of recLots) lot.deletedAt = null;
    return true;
  }

  function searchHits(companyId: string, q: string): SearchHit[] {
    const words = registerWords(q);
    const hits: SearchHit[] = [];
    for (const { record, deletedAt } of records.values()) {
      if (deletedAt !== null || record.companyId !== companyId) continue;
      const text = [
        record.challanNo ?? NO_CHALLAN_LABEL,
        record.jobWorkerName,
        record.remarks,
        ...record.lots.flatMap((lot) => [
          lot.lotNo,
          lot.denier,
          lot.colorLabel,
          ...lot.boxes.map((box) => box.boxNo),
        ]),
      ]
        .join(" ")
        .toLowerCase();
      if (!words.every((w) => text.includes(w))) continue;
      const noChallan = !record.makeChallan || !record.challanNo;
      hits.push({
        id: record.id,
        category: "job_work",
        title: noChallan ? NO_CHALLAN_LABEL : (record.challanNo ?? "Job work"),
        subtitle: [record.jobWorkerName, fmtDay(record.date)]
          .filter(Boolean)
          .join(" \u00b7 "),
        badge: noChallan ? NO_CHALLAN_LABEL : "Job work",
        href: `/job-work?task=view:${record.id}`,
      });
    }
    return hits.slice(0, 6);
  }

  // ── Hono routes ─────────────────────────────────────────────────────────────

  const jobWorkApp = new Hono();
  jobWorkApp.onError((error, c) => {
    if (error instanceof DemoFlowError) {
      return c.json({ error: error.code }, error.status);
    }
    throw error;
  });

  jobWorkApp.get("/next-numbers", (c) => {
    const query = datedCompanyQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const company = query.data.company;
    const jwNum = peekCounter(company, JOB_WORK_SERIES.send);
    return c.json({
      lot: peekCounter(company, LOT_COUNTER),
      jobBox: peekCounter(company, JW_BOX_COUNTER),
      deliveryBox: peekCounter(company, DC_BOX_COUNTER),
      jobChallan: formatOperationNumber(JOB_WORK_SERIES.send, jwNum),
    });
  });

  jobWorkApp.get("/past-cones", (c) => {
    const query = pastConesQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const denierKey = query.data.denier?.trim().toLowerCase() || null;
    const counts = new Map<number, number>();
    const active = [...records.values()]
      .filter(
        (entry) =>
          entry.deletedAt === null &&
          entry.record.companyId === query.data.company &&
          (!query.data.worker ||
            entry.record.jobWorkerId === query.data.worker),
      )
      .sort(
        (a, b) =>
          b.record.date.localeCompare(a.record.date) ||
          b.record.id.localeCompare(a.record.id),
      )
      .slice(0, 100);
    for (const { record } of active) {
      for (const lot of record.lots) {
        if (denierKey && lot.denier.trim().toLowerCase() !== denierKey)
          continue;
        for (const box of lot.boxes) {
          const val = Number(box.cones);
          if (Number.isInteger(val) && val > 0) {
            counts.set(val, (counts.get(val) ?? 0) + 1);
          }
        }
      }
    }
    const cones = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || b[0] - a[0])
      .slice(0, 8)
      .map(([v]) => v);
    return c.json({ cones });
  });

  jobWorkApp.get("/workers", (c) => {
    const query = companyQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const byWorker = new Map<string, JobWorkWorkerSummary>();
    for (const lot of lots.values()) {
      if (lot.companyId !== query.data.company || lot.deletedAt !== null) {
        continue;
      }
      const hydrated = hydrateLot(lot);
      let s = byWorker.get(lot.jobWorkerId);
      if (!s) {
        s = {
          jobWorkerId: lot.jobWorkerId,
          jobWorkerName: hydrated.jobWorkerName,
          sentCones: 0,
          sentKg: 0,
          goodCones: 0,
          goodKg: 0,
          rejectedCones: 0,
          rejectedKg: 0,
          lostCones: 0,
          lostKg: 0,
          pendingCones: 0,
          pendingKg: 0,
          lotsOut: 0,
          conesOutNoOrder: 0,
          uncountedLots: 0,
          oldestOpenDate: null,
        };
        byWorker.set(lot.jobWorkerId, s);
      }
      s.sentCones += hydrated.sentCones ?? 0;
      s.sentKg = roundKg(s.sentKg + (hydrated.sentKg ?? 0));
      s.goodCones += hydrated.goodCones ?? 0;
      s.goodKg = roundKg(s.goodKg + (hydrated.goodKg ?? 0));
      s.rejectedCones += hydrated.rejectedCones;
      s.rejectedKg = roundKg(s.rejectedKg + hydrated.rejectedKg);
      s.lostCones += hydrated.lostCones;
      s.lostKg = roundKg(s.lostKg + hydrated.lostKg);
      s.pendingCones += hydrated.pendingCones ?? 0;
      s.pendingKg = roundKg(s.pendingKg + (hydrated.pendingKg ?? 0));
      if (hydrated.state !== "returned") {
        s.lotsOut += 1;
        if (hydrated.allocations.length === 0) {
          s.conesOutNoOrder += hydrated.pendingCones ?? 0;
        }
        if (!s.oldestOpenDate || hydrated.date < s.oldestOpenDate) {
          s.oldestOpenDate = hydrated.date;
        }
      }
      if (!hydrated.counted) s.uncountedLots += 1;
    }
    return c.json({
      workers: [...byWorker.values()].sort((a, b) =>
        a.jobWorkerName.localeCompare(b.jobWorkerName),
      ),
    });
  });

  jobWorkApp.get("/rejects", (c) => {
    const query = companyQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const items: JobWorkRejectItem[] = [];
    for (const lot of lots.values()) {
      if (lot.companyId !== query.data.company || lot.deletedAt !== null) {
        continue;
      }
      const hydrated = hydrateLot(lot);
      if (hydrated.availableRejectsCones <= 0) continue;
      items.push({
        lotId: hydrated.id,
        recordId: hydrated.recordId,
        lotNo: hydrated.lotNo,
        date: hydrated.date,
        jobWorkerId: hydrated.jobWorkerId,
        jobWorkerName: hydrated.jobWorkerName,
        denier: hydrated.denier,
        colorId: hydrated.colorId,
        colorLabel: hydrated.colorLabel,
        rejectedCones: hydrated.rejectedCones,
        rejectedKg: hydrated.rejectedKg,
        redyedCones: hydrated.redyedFromCones,
        removedCones: hydrated.rejectsRemovedCones,
        availableCones: hydrated.availableRejectsCones,
        allocations: hydrated.allocations,
      });
    }
    items.sort(
      (a, b) => b.date.localeCompare(a.date) || b.lotId.localeCompare(a.lotId),
    );
    return c.json({ rejects: items });
  });

  jobWorkApp.get("/lots", async (c) => {
    const query = jobWorkLotsQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const { cursor: rawCursor, ...criteria } = query.data;
    const scope = await registerScope(
      { userId: data.user.id, authVersion: data.user.authVersion },
      "job-work:lots",
      criteria,
    );
    const cursor = readScopedCursor(rawCursor, scope, jobWorkLotCursorSchema);
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);
    const words = registerWords(criteria.q);
    const allFirm = [...lots.values()].filter(
      (l) => l.companyId === criteria.company && l.deletedAt === null,
    );
    const idSet = criteria.ids?.length ? new Set(criteria.ids) : null;
    const base = allFirm
      .map((l) => hydrateLot(l, true))
      .filter((lot) => {
        if (idSet && !idSet.has(lot.id.toLowerCase())) return false;
        if (criteria.worker && lot.jobWorkerId !== criteria.worker)
          return false;
        if (
          criteria.orderLine &&
          !lot.allocations.some((a) => a.orderLineId === criteria.orderLine)
        ) {
          return false;
        }
        if (
          criteria.redyeOf?.length &&
          !lot.redyeOf.some((ref) => criteria.redyeOf?.includes(ref.lotId))
        ) {
          return false;
        }
        if (criteria.unassigned && lot.allocations.length > 0) return false;
        if (words.length) {
          const text = [
            lot.lotNo,
            lot.denier,
            lot.colorLabel,
            lot.jobWorkerName,
          ]
            .join(" ")
            .toLowerCase();
          if (!words.every((w) => text.includes(w))) return false;
        }
        return true;
      });
    const outCount = base.filter((l) => l.state === "out").length;
    const partialCount = base.filter((l) => l.state === "partial").length;
    const returnedCount = base.filter((l) => l.state === "returned").length;
    const filtered = base
      .filter((l) => {
        if (criteria.state === "out") return l.state !== "returned";
        if (criteria.state === "returned") return l.state === "returned";
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    const afterCursor = cursor
      ? filtered.filter(
          (l) =>
            l.date < cursor.date ||
            (l.date === cursor.date && l.id < cursor.id),
        )
      : filtered;
    const pageSize = idSet
      ? Math.max(REGISTER_BATCH, idSet.size)
      : REGISTER_BATCH;
    const page = afterCursor.slice(0, pageSize);
    const last = page.at(-1);
    return c.json({
      lots: page,
      next:
        last && afterCursor.length > pageSize
          ? { scope, date: last.date, id: last.id }
          : null,
      summary: {
        total: allFirm.length,
        count: filtered.length,
        openTotal: allFirm.filter((l) => l.closedAt === null).length,
        outCount,
        partialCount,
        returnedCount,
      },
    });
  });

  jobWorkApp.post("/lots/:id/returns", async (c) => {
    const lotId = operationIdSchema.safeParse(c.req.param("id"));
    const body = jobWorkReturnCreateSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!lotId.success || !body.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const company = c.req.query("company") ?? body.data.company;
    if (!company) return c.json({ error: "invalid_request" }, 400);
    return c.json(recordReturn(company, lotId.data, body.data), 201);
  });

  jobWorkApp.post("/returns", async (c) => {
    const body = jobWorkBulkReturnSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const company = c.req.query("company") ?? body.data.company;
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const uniqueIds = [...new Set(body.data.lotIds)];
    for (const lotId of uniqueIds) {
      const lot = lots.get(lotId);
      if (!lot || lot.companyId !== company || lot.deletedAt !== null) {
        return c.json({ error: "not_found" }, 404);
      }
    }
    const updated = uniqueIds.map(
      (lotId) => recordReturn(company, lotId, { date: body.data.date }).lot,
    );
    return c.json({ lots: updated }, 201);
  });

  jobWorkApp.put("/returns/:id", async (c) => {
    const returnId = operationIdSchema.safeParse(c.req.param("id"));
    const body = jobWorkReturnUpdateSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!returnId.success || !body.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const company = c.req.query("company") ?? body.data.company;
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const ret = returns.get(returnId.data);
    if (!ret || ret.companyId !== company) {
      return c.json({ error: "not_found" }, 404);
    }
    const lot = lots.get(ret.lotId);
    if (!lot || lot.deletedAt !== null) {
      return c.json({ error: "not_found" }, 404);
    }
    ret.date = body.data.date;
    ret.cones = body.data.cones ?? null;
    ret.kg = body.data.kg ?? null;
    ret.rejectedCones = body.data.rejectedCones ?? 0;
    ret.rejectedKg = body.data.rejectedKg ?? 0;
    ret.note = body.data.note ?? "";
    const now = new Date().toISOString();
    const next = recalculateLotAfterReturnChange(
      lot,
      lotReturns(lot.id),
      now,
      body.data.rest,
    );
    lot.closedAt = next.closedAt;
    lot.lostCones = next.lostCones;
    lot.lostKg = next.lostKg;
    lot.updatedAt = now;
    return c.json({
      return: {
        id: ret.id,
        lotId: ret.lotId,
        date: ret.date,
        cones: ret.cones,
        kg: ret.kg,
        rejectedCones: ret.rejectedCones,
        rejectedKg: ret.rejectedKg,
        note: ret.note,
        createdBy: ret.createdBy,
        createdAt: ret.createdAt,
      },
      lot: hydrateLot(lot, true),
    });
  });

  jobWorkApp.delete("/returns/:id", (c) => {
    const returnId = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!returnId.success || !query.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const ret = returns.get(returnId.data);
    if (!ret || ret.companyId !== query.data.company) {
      return c.json({ error: "not_found" }, 404);
    }
    const lot = lots.get(ret.lotId);
    if (!lot || lot.deletedAt !== null) {
      return c.json({ error: "not_found" }, 404);
    }
    returns.delete(ret.id);
    const now = new Date().toISOString();
    const next = recalculateLotAfterReturnChange(lot, lotReturns(lot.id), now);
    lot.closedAt = next.closedAt;
    lot.lostCones = next.lostCones;
    lot.lostKg = next.lostKg;
    lot.updatedAt = now;
    return c.json({ lot: hydrateLot(lot, true) });
  });

  jobWorkApp.post("/lots/:id/reopen", (c) => {
    const lotId = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!lotId.success || !query.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const lot = lots.get(lotId.data);
    if (
      !lot ||
      lot.companyId !== query.data.company ||
      lot.deletedAt !== null
    ) {
      return c.json({ error: "not_found" }, 404);
    }
    lot.closedAt = null;
    lot.lostCones = 0;
    lot.lostKg = 0;
    lot.updatedAt = new Date().toISOString();
    return c.json({ lot: hydrateLot(lot, true) });
  });

  jobWorkApp.post("/lots/:id/assign", async (c) => {
    const lotId = operationIdSchema.safeParse(c.req.param("id"));
    const body = jobWorkLotAssignSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!lotId.success || !body.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const company = c.req.query("company") ?? body.data.company;
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const lot = lots.get(lotId.data);
    if (!lot || lot.companyId !== company || lot.deletedAt !== null) {
      return c.json({ error: "not_found" }, 404);
    }
    if (body.data.colorId !== undefined) {
      if (
        body.data.colorId !== null &&
        !data.masters.some(
          (m) => m.kind === "color" && m.id === body.data.colorId,
        )
      ) {
        return c.json({ error: "invalid_request" }, 400);
      }
      lot.colorId = body.data.colorId;
    }
    if (body.data.allocations !== undefined) {
      const ordersApi = getOrders();
      for (const alloc of body.data.allocations) {
        const order = ordersApi.findOrder(alloc.orderId);
        if (
          !order ||
          order.companyId !== company ||
          !order.lines.some((l) => l.id === alloc.orderLineId)
        ) {
          return c.json({ error: "invalid_request" }, 400);
        }
      }
      lot.allocations = body.data.allocations.map((a) => ({
        orderId: a.orderId,
        orderLineId: a.orderLineId,
        cones: a.cones,
      }));
    }
    const now = new Date().toISOString();
    lot.updatedAt = now;
    const recEntry = records.get(lot.recordId);
    if (recEntry) {
      const ordersApi = getOrders();
      recEntry.record = {
        ...recEntry.record,
        revision: recEntry.record.revision + 1,
        updatedAt: now,
        lots: recEntry.record.lots.map((item) =>
          item.id === lot.id
            ? {
                ...item,
                colorId: lot.colorId,
                colorLabel: colorName(lot.colorId),
                allocations: lot.allocations.map((alloc) => {
                  const order = ordersApi.findOrder(alloc.orderId);
                  return {
                    orderId: alloc.orderId,
                    orderLineId: alloc.orderLineId,
                    orderNo: order ? formatOrderNumber(order.number) : "",
                    partyName: order?.partyName ?? "",
                    cones: alloc.cones,
                  };
                }),
              }
            : item,
        ),
      };
    }
    return c.json({ lot: hydrateLot(lot, true) });
  });

  jobWorkApp.post("/lots/:id/rejects/remove", async (c) => {
    const lotId = operationIdSchema.safeParse(c.req.param("id"));
    const body = jobWorkRejectRemoveSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!lotId.success || !body.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const company = c.req.query("company") ?? body.data.company;
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const lot = lots.get(lotId.data);
    if (!lot || lot.companyId !== company || lot.deletedAt !== null) {
      return c.json({ error: "not_found" }, 404);
    }
    const rejected = lotReturns(lot.id).reduce(
      (sum, r) => sum + r.rejectedCones,
      0,
    );
    const redyed = redyedFrom(lot.id);
    const nextRemoved = lot.rejectsRemovedCones + body.data.cones;
    if (
      nextRemoved < 0 ||
      (body.data.cones > 0 && nextRemoved > rejected - redyed)
    ) {
      return c.json({ error: "rejects_changed" }, 409);
    }
    lot.rejectsRemovedCones = nextRemoved;
    lot.updatedAt = new Date().toISOString();
    return c.json({ lot: hydrateLot(lot, true) });
  });

  jobWorkApp.get("/records/operations/:id", (c) => {
    const id = c.req.param("id");
    const createdAt = c.req.query("createdAt") ?? "";
    const found = savedOps.get(id);
    if (!found) return c.json({ status: "not_saved" });
    if (found.createdAt !== createdAt) return c.json({ status: "unknown" });
    return c.json({
      status: "committed",
      result: operationRequestResultSchema.parse({ id: found.id }),
    });
  });

  jobWorkApp.get("/records", async (c) => {
    const query = jobWorkRecordsQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const scope = await registerScope(
      { userId: data.user.id, authVersion: data.user.authVersion },
      "operation:job_work",
      query.data,
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      operationCursorSchema,
    );
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);
    const allFirm = [...records.values()]
      .filter(
        (entry) =>
          entry.deletedAt === null &&
          entry.record.companyId === query.data.company,
      )
      .map((entry) => entry.record);
    const words = registerWords(query.data.q);
    const matching = allFirm
      .filter((rec) => {
        if (query.data.first && rec.date < query.data.first) return false;
        if (query.data.last && rec.date > query.data.last) return false;
        if (query.data.worker && rec.jobWorkerId !== query.data.worker) {
          return false;
        }
        if (words.length) {
          const text = [
            rec.challanNo ?? NO_CHALLAN_LABEL,
            rec.jobWorkerName,
            rec.remarks,
            ...rec.lots.flatMap((lot) => [
              lot.lotNo,
              lot.denier,
              lot.colorLabel,
              ...lot.boxes.map((b) => b.boxNo),
            ]),
          ]
            .join(" ")
            .toLowerCase();
          if (!words.every((w) => text.includes(w))) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const dir = query.data.direction === "asc" ? 1 : -1;
        let cmp = 0;
        if (query.data.sort === "netKg") {
          cmp = (a.totalNetKg ?? 0) - (b.totalNetKg ?? 0);
        } else if (query.data.sort === "challanNo") {
          cmp = (a.challanNo ?? "").localeCompare(b.challanNo ?? "");
        } else if (query.data.sort === "jobWorkerName") {
          cmp = a.jobWorkerName.localeCompare(b.jobWorkerName);
        } else {
          cmp = a.date.localeCompare(b.date);
        }
        return (
          dir * cmp || b.date.localeCompare(a.date) || b.id.localeCompare(a.id)
        );
      });
    const page = matching.slice(0, REGISTER_BATCH);
    const last = page.at(-1);
    return c.json({
      records: page,
      next:
        last && matching.length > REGISTER_BATCH
          ? { scope, id: last.id, date: last.date, value: last.date }
          : null,
      summary: {
        total: allFirm.length,
        count: matching.length,
        totalLots: matching.reduce((s, r) => s + r.totalLots, 0),
        totalBoxes: matching.reduce((s, r) => s + r.totalBoxes, 0),
        totalCones: matching.reduce((s, r) => s + (r.totalCones ?? 0), 0),
        totalNetKg: roundKg(
          matching.reduce((s, r) => s + (r.totalNetKg ?? 0), 0),
        ),
      },
    });
  });

  jobWorkApp.get("/records/:id", (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const entry = records.get(id.data);
    if (
      !entry ||
      entry.deletedAt !== null ||
      entry.record.companyId !== query.data.company
    ) {
      return c.json({ error: "not_found" }, 404);
    }
    const lotStates = [...lots.values()]
      .filter((l) => l.recordId === id.data && l.deletedAt === null)
      .sort((a, b) => a.position - b.position)
      .map((l) => hydrateLot(l, true));
    return c.json({ record: entry.record, lotStates });
  });

  jobWorkApp.on(["POST", "PUT"], ["/records", "/records/:id"], async (c) => {
    const id = operationIdSchema
      .nullable()
      .safeParse(c.req.param("id") ?? null);
    if (!id.success || (c.req.method === "POST") !== (id.data === null)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const opId = c.req.header("X-Operation-Id");
    const opAt = c.req.header("X-Operation-Created-At");
    const opRef = opId && opAt ? { id: opId, createdAt: opAt } : null;
    const body = await c.req.json().catch(() => null);
    const result = saveRecord(body, id.data, opRef);
    return c.json(result, id.data ? 200 : 201);
  });

  jobWorkApp.delete("/records/:id", async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    const body = operationDeleteSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!id.success || !query.success || !body.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const entry = records.get(id.data);
    if (
      !entry ||
      entry.deletedAt !== null ||
      entry.record.companyId !== query.data.company
    ) {
      return c.json({ error: "not_found" }, 404);
    }
    if (entry.record.revision !== body.data.revision) {
      return c.json({ error: "operation_revision_changed" }, 409);
    }
    const recLots = [...lots.values()].filter(
      (l) => l.recordId === id.data && l.deletedAt === null,
    );
    if (recLots.some((l) => lotIsInUse(l.id))) {
      return c.json({ error: "lot_in_use" }, 409);
    }
    const now = new Date().toISOString();
    entry.deletedAt = now;
    entry.record = {
      ...entry.record,
      revision: entry.record.revision + 1,
      updatedAt: now,
    };
    for (const lot of recLots) {
      lot.deletedAt = now;
      lot.updatedAt = now;
    }
    return c.body(null, 204);
  });

  // ── Order rows endpoint ─────────────────────────────────────────────────────

  function buildOrderRowItems(companyId: string): OrderRowItem[] {
    const ordersApi = getOrders();
    const allRows: OrderRowItem[] = [];
    for (const order of ordersApi.allActiveOrders(companyId)) {
      for (const line of order.lines) {
        const progress = lineProgress(
          companyId,
          line.id,
          line.status,
          line.targetCones,
          line.targetKg,
        );
        allRows.push({
          id: line.id,
          orderId: order.id,
          orderNumber: order.number,
          orderNo: formatOrderNumber(order.number),
          date: order.date,
          dueDate: order.dueDate,
          partyId: order.partyId,
          partyName: order.partyName,
          deliveryLocationId: order.deliveryLocationId,
          deliveryLocationAddress: order.deliveryLocationAddress,
          position: line.position,
          denier: line.denier,
          colorId: line.colorId,
          colorName: line.colorName,
          jobWorkerId: line.jobWorkerId,
          jobWorkerName: line.jobWorkerName,
          status: line.status,
          stage: computeOrderRowStage(line.status, progress),
          needs: orderRowNeeds(line.status, progress),
          progress,
        });
      }
    }
    return allRows;
  }

  function orderLinkedJobWork(
    companyId: string,
    orderId: string,
  ): OrderLinkedRecord[] {
    const matchedRecordIds = new Set<string>();
    for (const lot of lots.values()) {
      if (lot.deletedAt !== null || lot.companyId !== companyId) continue;
      if (lot.allocations.some((alloc) => alloc.orderId === orderId)) {
        matchedRecordIds.add(lot.recordId);
      }
    }
    const out: OrderLinkedRecord[] = [];
    for (const recordId of matchedRecordIds) {
      const entry = records.get(recordId);
      if (!entry || entry.deletedAt !== null) continue;
      const rec = entry.record;
      const noChallan = !rec.makeChallan || !rec.challanNo;
      out.push({
        kind: "job_work",
        id: rec.id,
        number: noChallan
          ? NO_CHALLAN_LABEL
          : (rec.challanNo ?? NO_CHALLAN_LABEL),
        date: rec.date,
        partyName: rec.jobWorkerName,
        netKg: rec.totalNetKg ?? 0,
        cones: rec.totalCones,
        status: noChallan ? NO_CHALLAN_LABEL : "Out",
      });
    }
    return out;
  }

  function orderJobWorkTotals(companyId: string, order: OrderRecord) {
    let sentKg = 0;
    let sentCones = 0;
    let receivedKg = 0;
    let receivedCones = 0;
    for (const line of order.lines) {
      const p = lineProgress(
        companyId,
        line.id,
        line.status,
        line.targetCones,
        line.targetKg,
      );
      sentKg += p.sentKg;
      sentCones += p.sentCones;
      receivedKg += p.goodKg;
      receivedCones += p.goodCones;
    }
    return {
      sentKg: roundKg(sentKg),
      sentCones: Math.round(sentCones),
      receivedKg: roundKg(receivedKg),
      receivedCones: Math.round(receivedCones),
    };
  }

  const orderRowsHandler = async (c: Context) => {
    const query = orderRowRegisterQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const { cursor: rawCursor, ...criteria } = query.data;
    const scope = await registerScope(
      { userId: data.user.id, authVersion: data.user.authVersion },
      "orders:rows",
      criteria,
    );
    const cursor = readScopedCursor(rawCursor, scope, orderRowCursorSchema);
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);
    const words = registerWords(criteria.q);
    const allRows = buildOrderRowItems(criteria.company);
    const idSet = criteria.ids?.length ? new Set(criteria.ids) : null;
    const base = allRows.filter((row) => {
      if (idSet && !idSet.has(row.id.toLowerCase())) return false;
      if (criteria.party && row.partyId !== criteria.party) return false;
      if (criteria.worker && row.jobWorkerId !== criteria.worker) return false;
      if (
        criteria.denier &&
        row.denier.trim().toLowerCase() !== criteria.denier.trim().toLowerCase()
      ) {
        return false;
      }
      if (criteria.color && row.colorId !== criteria.color) return false;
      if (words.length) {
        const text = [
          row.orderNo,
          row.partyName,
          row.denier,
          row.colorName ?? "",
          row.jobWorkerName ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!words.every((w) => text.includes(w))) return false;
      }
      return true;
    });
    const isActive = (r: OrderRowItem) =>
      r.status !== "completed" && r.status !== "cancelled";
    const needCounts = {
      activeCount: base.filter(isActive).length,
      openTotal: allRows.filter(isActive).length,
      toSendCount: base.filter((r) => isActive(r) && r.needs.toSend).length,
      atWorkerCount: base.filter((r) => isActive(r) && r.needs.atWorker).length,
      readyCount: base.filter((r) => isActive(r) && r.needs.ready).length,
      finishedCount: base.filter((r) => r.status === "completed").length,
      cancelledCount: base.filter((r) => r.status === "cancelled").length,
    };
    const filtered = base
      .filter((r) => {
        if (!criteria.needs) return idSet ? true : isActive(r);
        if (criteria.needs === "finished") return r.status === "completed";
        if (criteria.needs === "cancelled") return r.status === "cancelled";
        if (!isActive(r)) return false;
        if (criteria.needs === "to_send") return r.needs.toSend;
        if (criteria.needs === "at_worker") return r.needs.atWorker;
        return r.needs.ready;
      })
      .sort((a, b) => {
        const dir = criteria.direction === "asc" ? 1 : -1;
        let cmp = 0;
        if (criteria.sort === "due") {
          if (a.dueDate === null && b.dueDate === null) cmp = 0;
          else if (a.dueDate === null) return 1;
          else if (b.dueDate === null) return -1;
          else cmp = a.dueDate.localeCompare(b.dueDate);
        } else if (criteria.sort === "party") {
          cmp = a.partyName
            .toLowerCase()
            .localeCompare(b.partyName.toLowerCase());
        } else {
          cmp = a.date.localeCompare(b.date);
        }
        return (
          dir * cmp ||
          (criteria.sort === "date" ? 0 : b.date.localeCompare(a.date)) ||
          b.orderId.localeCompare(a.orderId) ||
          a.position - b.position ||
          a.id.localeCompare(b.id)
        );
      });
    const afterCursor = cursor
      ? filtered.filter((row) => {
          const dir = criteria.direction === "asc" ? 1 : -1;
          if (criteria.sort === "date") {
            const cmp = dir * row.date.localeCompare(cursor.date);
            if (cmp !== 0) return cmp > 0;
          } else if (criteria.sort === "due") {
            const aVal = row.dueDate;
            const bVal = cursor.value ?? null;
            if (aVal !== bVal) {
              if (aVal === null) return true;
              if (bVal === null) return false;
              const cmp = dir * aVal.localeCompare(bVal);
              if (cmp !== 0) return cmp > 0;
            }
            if (row.date !== cursor.date) return row.date < cursor.date;
          } else if (criteria.sort === "party") {
            const aVal = row.partyName.toLowerCase();
            const bVal = cursor.value ?? "";
            const cmp = dir * aVal.localeCompare(bVal);
            if (cmp !== 0) return cmp > 0;
            if (row.date !== cursor.date) return row.date < cursor.date;
          }
          if (cursor.orderId !== undefined && cursor.position !== undefined) {
            if (row.orderId !== cursor.orderId) {
              return row.orderId < cursor.orderId;
            }
            if (row.position !== cursor.position) {
              return row.position > cursor.position;
            }
            return row.id > cursor.id;
          }
          return row.id < cursor.id;
        })
      : filtered;
    const rowPageSize = idSet
      ? Math.max(REGISTER_BATCH, idSet.size)
      : REGISTER_BATCH;
    const page = afterCursor.slice(0, rowPageSize);
    const last = page.at(-1);
    return c.json({
      rows: page,
      next:
        last && afterCursor.length > rowPageSize
          ? {
              scope,
              date: last.date,
              id: last.id,
              orderId: last.orderId,
              position: last.position,
              ...(criteria.sort === "date"
                ? {}
                : {
                    value:
                      criteria.sort === "due"
                        ? last.dueDate
                        : last.partyName.toLowerCase(),
                  }),
            }
          : null,
      summary: {
        total: allRows.length,
        count: filtered.length,
        ...needCounts,
      },
    });
  };

  // ── Tracker route ───────────────────────────────────────────────────────────

  const trackerApp = new Hono();
  trackerApp.get("/", async (c) => {
    const query = trackerQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const { cursor: rawCursor, ...criteria } = query.data;
    const scope = await registerScope(
      { userId: data.user.id, authVersion: data.user.authVersion },
      "tracker",
      criteria,
    );
    const cursor = readScopedCursor(rawCursor, scope, trackerCursorSchema);
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);
    const dir = criteria.direction === "asc" ? 1 : -1;
    const words = registerWords(criteria.q);
    if (criteria.tab === "noOrder") {
      const matching = [...lots.values()]
        .filter(
          (lot) =>
            lot.companyId === criteria.company &&
            lot.deletedAt === null &&
            lot.allocations.length === 0 &&
            (!criteria.worker || lot.jobWorkerId === criteria.worker) &&
            (!criteria.denier ||
              lot.denier.toLowerCase() === criteria.denier.toLowerCase()) &&
            (!criteria.color || lot.colorId === criteria.color) &&
            (!criteria.first || lot.date >= criteria.first) &&
            (!criteria.last || lot.date <= criteria.last),
        )
        .map((l) => hydrateLot(l))
        .filter((lot) => {
          if (!words.length) return true;
          const text = [
            lot.lotNo,
            lot.denier,
            lot.colorLabel,
            lot.jobWorkerName,
          ]
            .join(" ")
            .toLowerCase();
          return words.every((w) => text.includes(w));
        })
        .sort(
          (a, b) =>
            dir * (a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
        );
      const totals: TrackerTotals = {
        orderedCones: 0,
        orderedKg: 0,
        sentCones: 0,
        sentKg: 0,
        goodCones: 0,
        goodKg: 0,
        rejectedCones: 0,
        rejectedOpenCones: 0,
        lostCones: 0,
        lostKg: 0,
        deliveredCones: 0,
        deliveredKg: 0,
        leftCones: null,
        leftKg: null,
        weightDiffKg: null,
      };
      let diffSent = 0;
      let diffRet = 0;
      let hasDiff = false;
      for (const lot of matching) {
        if (!lot.isRedye) {
          totals.sentCones += lot.sentCones ?? 0;
          totals.sentKg = roundKg(totals.sentKg + (lot.sentKg ?? 0));
        }
        totals.goodCones += lot.goodCones ?? 0;
        totals.goodKg = roundKg(totals.goodKg + (lot.goodKg ?? 0));
        totals.rejectedCones += lot.rejectedCones;
        totals.rejectedOpenCones += lot.availableRejectsCones;
        totals.lostCones += lot.lostCones;
        totals.lostKg = roundKg(totals.lostKg + lot.lostKg);
        if (lot.sentKg !== null && lot.returnedKg !== null) {
          hasDiff = true;
          diffSent += lot.sentKg;
          diffRet += lot.returnedKg;
        }
      }
      totals.weightDiffKg = hasDiff
        ? computeWeightDiffKg(diffSent, diffRet)
        : null;
      const afterCursor = cursor
        ? matching.filter(
            (lot) =>
              dir *
                (lot.date.localeCompare(cursor.date) ||
                  lot.id.localeCompare(cursor.id)) >
              0,
          )
        : matching;
      const pageLots = afterCursor.slice(0, REGISTER_BATCH);
      const lastLot = pageLots.at(-1);
      const entries: TrackerEntry[] = pageLots.map((lot) => {
        let deliveredCones = 0;
        let deliveredKg = 0;
        for (const del of deliveryLines.values()) {
          if (del.deletedAt === null && del.lotId === lot.id) {
            deliveredCones += del.cones ?? 0;
            deliveredKg += del.netKg;
          }
        }
        deliveredKg = roundKg(deliveredKg);
        return {
          id: lot.id,
          kind: "no_order_lot",
          date: lot.date,
          refNo: lot.challanNo ?? `Lot ${lot.lotNo}`,
          partyId: null,
          partyName: null,
          jobWorkerId: lot.jobWorkerId,
          jobWorkerName: lot.jobWorkerName,
          denier: lot.denier,
          colorId: lot.colorId,
          colorName: lot.colorId ? lot.colorLabel : null,
          orderId: null,
          lotNo: lot.lotNo,
          orderedCones: null,
          orderedKg: null,
          sentCones: lot.sentCones,
          sentKg: lot.sentKg,
          goodCones: lot.goodCones,
          goodKg: lot.goodKg,
          rejectedCones: lot.rejectedCones,
          rejectedOpenCones: lot.availableRejectsCones,
          lostCones: lot.lostCones,
          lostKg: lot.lostKg,
          deliveredCones,
          deliveredKg,
          leftCones:
            lot.goodCones !== null
              ? Math.max(0, lot.goodCones - deliveredCones)
              : lot.pendingCones,
          leftKg:
            lot.goodKg !== null
              ? roundKg(Math.max(0, lot.goodKg - deliveredKg))
              : lot.pendingKg,
          weightDiffKg: lot.weightDiffKg,
          counted: lot.counted,
          stage: null,
          needs: null,
        };
      });
      return c.json({
        tab: "noOrder",
        entries,
        next:
          lastLot && afterCursor.length > REGISTER_BATCH
            ? { scope, date: lastLot.date, id: lastLot.id }
            : null,
        totals,
        count: matching.length,
      });
    }

    const ordersApi = getOrders();
    const entries: TrackerEntry[] = [];
    const totals: TrackerTotals = {
      orderedCones: 0,
      orderedKg: 0,
      sentCones: 0,
      sentKg: 0,
      goodCones: 0,
      goodKg: 0,
      rejectedCones: 0,
      rejectedOpenCones: 0,
      lostCones: 0,
      lostKg: 0,
      deliveredCones: 0,
      deliveredKg: 0,
      leftCones: 0,
      leftKg: 0,
      weightDiffKg: null,
    };
    let hasLeftCones = false;
    let hasLeftKg = false;
    let diffTotal = 0;
    let hasDiff = false;
    for (const order of ordersApi.allActiveOrders(criteria.company)) {
      if (criteria.party && order.partyId !== criteria.party) continue;
      if (criteria.first && order.date < criteria.first) continue;
      if (criteria.last && order.date > criteria.last) continue;
      for (const line of order.lines) {
        if (criteria.worker && line.jobWorkerId !== criteria.worker) continue;
        if (
          criteria.denier &&
          line.denier.toLowerCase() !== criteria.denier.toLowerCase()
        ) {
          continue;
        }
        if (criteria.color && line.colorId !== criteria.color) continue;
        const refNo = formatOrderNumber(order.number);
        if (words.length) {
          const text = [
            refNo,
            order.partyName,
            line.denier,
            line.colorName ?? "",
          ]
            .join(" ")
            .toLowerCase();
          if (!words.every((w) => text.includes(w))) continue;
        }
        const progress = lineProgress(
          criteria.company,
          line.id,
          line.status,
          line.targetCones,
          line.targetKg,
        );
        const lineLots = [...lots.values()].filter(
          (lot) =>
            lot.companyId === criteria.company &&
            lot.deletedAt === null &&
            lot.allocations.some((a) => a.orderLineId === line.id),
        );
        let lSent = 0;
        let lRet = 0;
        let lHasBoth = false;
        for (const l of lineLots) {
          const retKg = lotReturns(l.id).reduce(
            (s, r) => (r.kg !== null ? s + r.kg : s),
            0,
          );
          const hasRetKg = lotReturns(l.id).some((r) => r.kg !== null);
          if (l.sentKg !== null && hasRetKg) {
            lHasBoth = true;
            lSent += l.sentKg;
            lRet += retKg;
          }
        }
        const weightDiffKg = lHasBoth ? computeWeightDiffKg(lSent, lRet) : null;
        const isCancelled = line.status === "cancelled";
        const isFinished = line.status === "completed";
        const leftCones =
          isCancelled || isFinished || line.targetCones === null
            ? null
            : Math.max(0, line.targetCones - progress.deliveredCones);
        const leftKg =
          isCancelled || isFinished || line.targetKg === null
            ? null
            : roundKg(Math.max(0, line.targetKg - progress.deliveredKg));
        if (!isCancelled) {
          totals.orderedCones += line.targetCones ?? 0;
          totals.orderedKg = roundKg(totals.orderedKg + (line.targetKg ?? 0));
          totals.sentCones += progress.sentCones;
          totals.sentKg = roundKg(totals.sentKg + progress.sentKg);
          totals.goodCones += progress.goodCones;
          totals.goodKg = roundKg(totals.goodKg + progress.goodKg);
          totals.rejectedCones += progress.rejectedCones;
          totals.rejectedOpenCones += progress.rejectedOpenCones;
          totals.lostCones += progress.lostCones;
          totals.lostKg = roundKg(totals.lostKg + progress.lostKg);
          totals.deliveredCones += progress.deliveredCones;
          totals.deliveredKg = roundKg(
            totals.deliveredKg + progress.deliveredKg,
          );
          if (leftCones !== null) {
            hasLeftCones = true;
            totals.leftCones = (totals.leftCones ?? 0) + leftCones;
          }
          if (leftKg !== null) {
            hasLeftKg = true;
            totals.leftKg = roundKg((totals.leftKg ?? 0) + leftKg);
          }
          if (weightDiffKg !== null) {
            hasDiff = true;
            diffTotal = roundKg(diffTotal + weightDiffKg);
          }
        }
        entries.push({
          id: line.id,
          kind: "order_row",
          date: order.date,
          refNo,
          partyId: order.partyId,
          partyName: order.partyName,
          jobWorkerId: line.jobWorkerId,
          jobWorkerName: line.jobWorkerName,
          denier: line.denier,
          colorId: line.colorId,
          colorName: line.colorName,
          orderId: order.id,
          lotNo: null,
          orderedCones: isCancelled ? null : line.targetCones,
          orderedKg: isCancelled ? null : line.targetKg,
          sentCones: progress.sentCones,
          sentKg: progress.sentKg,
          goodCones: progress.goodCones,
          goodKg: progress.goodKg,
          rejectedCones: progress.rejectedCones,
          rejectedOpenCones: progress.rejectedOpenCones,
          lostCones: progress.lostCones,
          lostKg: progress.lostKg,
          deliveredCones: progress.deliveredCones,
          deliveredKg: progress.deliveredKg,
          leftCones,
          leftKg,
          weightDiffKg,
          counted: progress.counted,
          stage: computeOrderRowStage(line.status, progress),
          needs: orderRowNeeds(line.status, progress),
        });
      }
    }
    totals.leftCones = hasLeftCones ? totals.leftCones : null;
    totals.leftKg = hasLeftKg ? totals.leftKg : null;
    totals.weightDiffKg = hasDiff ? diffTotal : null;
    entries.sort(
      (a, b) =>
        dir * (a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    );
    const afterCursor = cursor
      ? entries.filter(
          (entry) =>
            dir *
              (entry.date.localeCompare(cursor.date) ||
                entry.id.localeCompare(cursor.id)) >
            0,
        )
      : entries;
    const pageEntries = afterCursor.slice(0, REGISTER_BATCH);
    const lastEntry = pageEntries.at(-1);
    return c.json({
      tab: "orders",
      entries: pageEntries,
      next:
        lastEntry && afterCursor.length > REGISTER_BATCH
          ? { scope, date: lastEntry.date, id: lastEntry.id }
          : null,
      totals,
      count: entries.length,
    });
  });

  function seedFlowData() {
    const ordersApi = getOrders();
    const activeOrders = ordersApi.allActiveOrders("demo-company");
    const ord1 = activeOrders[0];
    const ord2 = activeOrders[1];
    const ord3 = activeOrders[2];
    const isoDay = (offset: number) =>
      new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

    // Ensure every state has a live order row and lot when seeded.
    if (!ord1 || !ord2) return;
    const ord1Line0 = ord1.lines[0];
    const ord1Line1 = ord1.lines[1] ?? ord1Line0;
    const ord2Line0 = ord2.lines[0];
    if (!ord1Line0 || !ord2Line0) return;

    // 1. Out lot (no return yet) for ORD-1 line 0 at Surat Dye Works
    const jw1 = saveRecord(
      {
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          date: isoDay(-8),
          jobWorkerId: "demo-worker",
          jobWorkerName: "Surat Dye Works",
          deliveryLocationId: "demo-worker-location-1",
          deliveryLocationLabel: "",
          remarks: "Demo lot out at worker",
          makeChallan: true,
          lots: [
            {
              key: "seed-l1",
              lotNo: "101",
              denier: ord1Line0.denier,
              colorId: ord1Line0.colorId,
              colorLabel: ord1Line0.colorName ?? "",
              allocations: [
                {
                  orderId: ord1.id,
                  orderLineId: ord1Line0.id,
                  orderNo: formatOrderNumber(ord1.number),
                  partyName: ord1.partyName,
                  cones: 60,
                },
              ],
              redyeOf: [],
              boxes: [
                {
                  key: "seed-b1",
                  boxNo: "1",
                  cones: "30",
                  grossKg: "32.5",
                  tareKg: "2.5",
                },
                {
                  key: "seed-b2",
                  boxNo: "2",
                  cones: "30",
                  grossKg: "32.2",
                  tareKg: "2.2",
                },
              ],
            },
          ],
        },
      },
      null,
    );

    // 2. Shared lot split across two order rows + partial return with rejects + re-dye!
    const jw2 = saveRecord(
      {
        revision: null,
        reason: "",
        fields: {
          companyId: "demo-company",
          date: isoDay(-6),
          jobWorkerId: "demo-in-house",
          jobWorkerName: "In-House",
          deliveryLocationId: null,
          deliveryLocationLabel: "",
          remarks: "Shared in-house batch",
          makeChallan: true,
          lots: [
            {
              key: "seed-l2",
              lotNo: "102",
              denier: ord2Line0.denier,
              colorId: ord2Line0.colorId,
              colorLabel: ord2Line0.colorName ?? "",
              allocations: [
                {
                  orderId: ord2.id,
                  orderLineId: ord2Line0.id,
                  orderNo: formatOrderNumber(ord2.number),
                  partyName: ord2.partyName,
                  cones: 50,
                },
                ...(ord1Line1
                  ? [
                      {
                        orderId: ord1.id,
                        orderLineId: ord1Line1.id,
                        orderNo: formatOrderNumber(ord1.number),
                        partyName: ord1.partyName,
                        cones: 30,
                      },
                    ]
                  : []),
              ],
              redyeOf: [],
              boxes: [
                {
                  key: "seed-b3",
                  boxNo: "3",
                  cones: "40",
                  grossKg: "44",
                  tareKg: "4",
                },
                {
                  key: "seed-b4",
                  boxNo: "4",
                  cones: "40",
                  grossKg: "43.5",
                  tareKg: "3.5",
                },
              ],
            },
            // Kg-only advance lot with no order and blank color
            {
              key: "seed-l3",
              lotNo: "103",
              denier: "150/48",
              colorId: null,
              colorLabel: "",
              allocations: [],
              redyeOf: [],
              boxes: [
                {
                  key: "seed-b5",
                  boxNo: "5",
                  cones: "",
                  grossKg: "55",
                  tareKg: "5",
                },
              ],
            },
          ],
        },
      },
      null,
    );

    const rec2Lots = [...lots.values()].filter((l) => l.recordId === jw2.id);
    const sharedLot = rec2Lots.find((l) => l.lotNo === "102");
    if (sharedLot) {
      // Returned with 10 rejects, closed.
      recordReturn("demo-company", sharedLot.id, {
        date: isoDay(-4),
        cones: 80,
        kg: 79.1,
        rejectedCones: 10,
        rejectedKg: 9.8,
        note: "10 cones patchy shade",
        rest: "close",
      });

      // Re-dye 6 of those 10 rejects with "No challan" (leaving 4 available!)
      const redyeRec = saveRecord(
        {
          revision: null,
          reason: "",
          fields: {
            companyId: "demo-company",
            date: isoDay(-3),
            jobWorkerId: "demo-in-house",
            jobWorkerName: "In-House",
            deliveryLocationId: null,
            deliveryLocationLabel: "",
            remarks: "Re-dye from Lot 102 rejects",
            makeChallan: false,
            lots: [
              {
                key: "seed-l4",
                lotNo: "104",
                denier: ord2Line0.denier,
                colorId: ord2Line0.colorId,
                colorLabel: ord2Line0.colorName ?? "",
                allocations: [],
                redyeOf: [
                  {
                    lotId: sharedLot.id,
                    lotNo: "102",
                    cones: 6,
                  },
                ],
                boxes: [
                  {
                    key: "seed-b6",
                    boxNo: "6",
                    cones: "6",
                    grossKg: "",
                    tareKg: "",
                  },
                ],
              },
            ],
          },
        },
        null,
      );
      void redyeRec;
    }

    // 3. Partial counted return with pending rest + uncounted return on another lot
    const ord3Line0 = ord3?.lines[0];
    if (ord3 && ord3Line0) {
      const jw3 = saveRecord(
        {
          revision: null,
          reason: "",
          fields: {
            companyId: "demo-company",
            date: isoDay(-5),
            jobWorkerId: "demo-worker",
            jobWorkerName: "Surat Dye Works",
            deliveryLocationId: null,
            deliveryLocationLabel: "",
            remarks: "Cones-only uncounted demo lot",
            makeChallan: true,
            lots: [
              {
                key: "seed-l5",
                lotNo: "105",
                denier: ord3Line0.denier,
                colorId: ord3Line0.colorId,
                colorLabel: ord3Line0.colorName ?? "",
                allocations: [
                  {
                    orderId: ord3.id,
                    orderLineId: ord3Line0.id,
                    orderNo: formatOrderNumber(ord3.number),
                    partyName: ord3.partyName,
                    cones: 40,
                  },
                ],
                redyeOf: [],
                boxes: [
                  {
                    key: "seed-b7",
                    boxNo: "7",
                    cones: "40",
                    grossKg: "",
                    tareKg: "",
                  },
                ],
              },
            ],
          },
        },
        null,
      );
      const lot105 = [...lots.values()].find((l) => l.recordId === jw3.id);
      if (lot105) {
        recordReturn("demo-company", lot105.id, {
          date: isoDay(-2),
          cones: null,
          kg: null,
        });
      }
    }

    void jw1;
    // Note counters have bumped past 105 / 7 automatically!
  }

  function exportState() {
    return {
      records: [...records.values()].map((entry) => ({
        record: structuredClone(entry.record),
        deletedAt: entry.deletedAt,
      })),
      lots: [...lots.values()].map((lot) => structuredClone(lot)),
      returns: [...returns.values()].map((ret) => structuredClone(ret)),
      deliveryLines: [...deliveryLines.values()].map((line) =>
        structuredClone(line),
      ),
      counters: Object.fromEntries(counters.entries()),
    };
  }

  function replaceState(state: {
    records: readonly DemoFlowRecord[];
    lots: readonly DemoLot[];
    returns: readonly DemoReturn[];
    deliveryLines: readonly DemoDeliveryLine[];
    counters: Record<string, number>;
  }) {
    records.clear();
    for (const entry of state.records) {
      records.set(entry.record.id, {
        record: structuredClone(entry.record),
        deletedAt: entry.deletedAt,
      });
    }
    lots.clear();
    for (const lot of state.lots) {
      lots.set(lot.id, structuredClone(lot));
    }
    returns.clear();
    for (const ret of state.returns) {
      returns.set(ret.id, structuredClone(ret));
    }
    deliveryLines.clear();
    for (const line of state.deliveryLines) {
      deliveryLines.set(line.id, structuredClone(line));
    }
    counters.clear();
    for (const [key, value] of Object.entries(state.counters)) {
      if (Number.isSafeInteger(value) && value >= 1) counters.set(key, value);
    }
    // Never let LOT / JWBOX / DCBOX counters fall behind existing records.
    for (const lot of lots.values()) {
      bumpCounterPast(lot.companyId, LOT_COUNTER, lot.lotNo);
    }
    for (const entry of records.values()) {
      for (const lot of entry.record.lots) {
        bumpCounterPast(entry.record.companyId, LOT_COUNTER, lot.lotNo);
        for (const box of lot.boxes) {
          bumpCounterPast(entry.record.companyId, JW_BOX_COUNTER, box.boxNo);
        }
      }
    }
  }

  return {
    jobWorkApp,
    trackerApp,
    orderRowsHandler,
    peekCounter,
    takeCounter,
    bumpCounterPast,
    getLotNo,
    syncDeliveryChallan,
    setDeliveryLinesDeleted,
    reopenFinishedBy,
    lineProgress,
    buildOrderRowItems,
    orderLinkedJobWork,
    orderJobWorkTotals,
    deliveryTotalsForOrder,
    recycleItems,
    restoreRecord,
    searchHits,
    seedFlowData,
    saveRecord,
    recordReturn,
    exportState,
    replaceState,
  };
}
