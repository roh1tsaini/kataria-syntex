/**
 * Dev mode's Job Work and order rows, kept in memory by the rules of
 * apps/app/src/server/modules/job-work-flow.ts.
 */
import { newRecordId } from "@kataria-syntex/shared/record-id";
import { Hono, type Context } from "hono";
import { object } from "zod";
import {
  DC_BOX_COUNTER,
  JW_BOX_COUNTER,
  LOT_COUNTER,
  NO_CHALLAN_LABEL,
  computeLotState,
  computeLotTotals,
  jobWorkTotals,
  computeOrderRowProgress,
  computeOrderRowStage,
  computeReturnOutcome,
  computeWeightDiffKg,
  orderRowNeeds,
  recalculateLotAfterReturnChange,
  recalculateLotAfterReturnDeleted,
  recalculateLotAfterSentChange,
  type OrderRowProgress,
} from "@kataria-syntex/shared/flow-core";
import {
  jobWorkBulkReturnSchema,
  jobWorkLotAssignSchema,
  jobWorkLotCursorSchema,
  jobWorkLotsQuerySchema,
  jobWorkRecordSchema,
  jobWorkRejectRemoveSchema,
  jobWorkReturnCreateSchema,
  jobWorkReturnUpdateSchema,
  jobWorkSaveSchema,
  orderRowCursorSchema,
  orderRowRegisterQuerySchema,
  pastConesQuerySchema,
  type JobWorkLotRecord,
  type JobWorkLotStateRecord,
  type JobWorkRecord,
  type JobWorkReturnCreate,
  type JobWorkReturnRecord,
  type OrderRowItem,
} from "@kataria-syntex/shared/job-work-flow";
import {
  operationDeleteSchema,
  operationIdSchema,
} from "@kataria-syntex/shared/challan";
import { challanRowWeights } from "@kataria-syntex/shared/challan-core";
import type { OrderLinkedRecord } from "@kataria-syntex/shared/orders-core";
import type { OrderRecord } from "@kataria-syntex/shared/orders";
import type { MasterRecord } from "@kataria-syntex/shared/masters";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import type { SearchHit } from "@kataria-syntex/shared/search-core";
import { canView } from "@kataria-syntex/shared/access";
import { fmtDay } from "@kataria-syntex/shared/format";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  REGISTER_BATCH,
  readScopedCursor,
  registerScope,
  registerWords,
} from "../../src/server/lib/register-read.ts";
import {
  assertLotSeen,
  conesByLot,
  lotKey,
  rejectItem,
  returnFields,
  sameAssignment,
  sameReturn,
  summarizeWorkers,
  usualCones,
} from "../../src/server/modules/job-work-rules.ts";
import {
  linkedRecord,
  RegisterError,
} from "../../src/server/modules/operation-register-rules.ts";
import { jobWorkBinItem } from "../../src/server/modules/recycle-bin-rules.ts";
import type { DevChallanTypes } from "./challan-types.ts";
import type { DevRecords } from "./records.ts";
import { createDevSaves } from "./save-once.ts";
import type { DevStateSnapshot } from "./state-store.ts";

const MAX_SEQUENCE = 2_147_483_647;
const companyQuery = object({ company: operationIdSchema });

type DevLot = DevStateSnapshot["flowLots"][number];
type DevReturn = DevStateSnapshot["flowReturns"][number];
type DevDeliveryLine = DevStateSnapshot["flowDeliveryLines"][number];
type DevFlowRecord = DevStateSnapshot["flowRecords"][number];

type OrdersAccess = {
  allActiveOrders: (companyId: string) => OrderRecord[];
  findOrder: (id: string) => OrderRecord | null;
  /** One in the Recycle bin too. */
  storedOrder: (id: string) => OrderRecord | null;
  storedOrders: (companyId: string) => OrderRecord[];
};

export function createDevJobWorkFlow(
  data: DevRecords,
  types: DevChallanTypes,
  getOrders: () => OrdersAccess,
  /** One in the Recycle bin too. */
  findMaster: (id: string) => MasterRecord | null,
  consumeDraft: (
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
  /**
   * A save's lot or box numbers, by the server's `fillReservedNumbers`. The
   * count moves when the caller commits, so a refused save uses none.
   */
  const fillNumbers = (
    company: string,
    series: string,
    typed: readonly string[],
  ) => {
    const given = new Set(typed.map((value) => value.trim()));
    let next = peekCounter(company, series);
    const numbers = typed.map((value) => {
      const text = value.trim();
      if (text) {
        const number = /^\d+$/.test(text) ? Number(text) : 0;
        if (number >= next && number < MAX_SEQUENCE) next = number + 1;
        return text;
      }
      while (given.has(String(next))) next++;
      if (next >= MAX_SEQUENCE)
        throw new RegisterError("operation_number_unavailable", 409);
      return String(next++);
    });
    return {
      numbers,
      commit: () => void counters.set(counterKey(company, series), next),
    };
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

  const records = new Map<string, DevFlowRecord>();
  const lots = new Map<string, DevLot>();
  const returns = new Map<string, DevReturn>();
  const deliveryLines = new Map<string, DevDeliveryLine>();
  const saves = createDevSaves();

  const colorName = (colorId: string | null): string => {
    if (!colorId) return "";
    const found = findMaster(colorId);
    return found?.kind === "color" ? found.name : "";
  };
  const partyName = (partyId: string): string => {
    const found = findMaster(partyId);
    return found?.kind === "party" ? found.name : "";
  };

  function lotReturns(lotId: string): DevReturn[] {
    return [...returns.values()]
      .filter((r) => r.lotId === lotId)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  /** Cones of this lot's rejects that other lots took again. */
  function redyedFrom(
    lotId: string,
    ownLotIds: ReadonlySet<string> = new Set(),
  ): number {
    let total = 0;
    for (const lot of lots.values())
      if (lot.deletedAt === null && !ownLotIds.has(lot.id))
        for (const ref of lot.redyeOf)
          if (ref.sourceLotId === lotId) total += ref.cones;
    return total;
  }

  /** A live lot of the firm; anything else does not exist for it. */
  function ownLot(companyId: string, lotId: string): DevLot {
    const lot = lots.get(lotId);
    if (!lot || lot.companyId !== companyId || lot.deletedAt !== null)
      throw new RegisterError("not_found", 404);
    return lot;
  }

  const firmLots = (companyId: string) =>
    [...lots.values()].filter(
      (lot) => lot.companyId === companyId && lot.deletedAt === null,
    );

  /** Each order a lot is for, by the names the order has now. */
  const nameAllocations = (allocations: DevLot["allocations"]) =>
    allocations.map(({ orderId, cones }) => {
      const order = getOrders().storedOrder(orderId);
      return {
        orderId,
        orderNo: order?.orderNo ?? "",
        partyName: order?.partyName ?? "",
        cones,
      };
    });

  const presentReturn = ({
    companyId: _company,
    ...fields
  }: DevReturn): JobWorkReturnRecord => fields;

  function hydrateLot(
    lot: DevLot,
    includeReturns = false,
  ): JobWorkLotStateRecord {
    const back = lotReturns(lot.id);
    const redyedFromCones = redyedFrom(lot.id);
    const { isClosed: _closed, ...computed } = computeLotState(
      lot,
      back,
      redyedFromCones,
    );
    const { companyId: _company, deletedAt: _bin, ...own } = lot;
    const record = records.get(lot.recordId)?.record;
    return {
      ...own,
      challanNo: record?.challanNo ?? null,
      makeChallan: record?.makeChallan ?? true,
      colorLabel: colorName(lot.colorId),
      jobWorkerName: partyName(lot.jobWorkerId),
      ...computed,
      redyedFromCones,
      allocations: nameAllocations(lot.allocations),
      redyeOf: lot.redyeOf.map((ref) => ({
        lotId: ref.sourceLotId,
        lotNo: lots.get(ref.sourceLotId)?.lotNo ?? "",
        cones: ref.cones,
      })),
      ...(includeReturns ? { returns: back.map(presentReturn) } : {}),
    };
  }

  function lotIsInUse(lotId: string): boolean {
    if (lotReturns(lotId).length > 0) return true;
    if (redyedFrom(lotId) > 0) return true;
    for (const del of deliveryLines.values()) {
      if (del.deletedAt === null && del.lotId === lotId) return true;
    }
    return false;
  }

  function saveRecord(rawInput: unknown, id: string | null): { id: string } {
    const parsed = jobWorkSaveSchema.safeParse(rawInput);
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    const input = parsed.data;
    if ((id === null) !== (input.revision === null)) {
      throw new RegisterError("invalid_request", 400);
    }
    const draftId = input.draftId ?? null;
    // A draft has no number of its own, so it always takes the next one.
    if (
      (draftId && (id !== null || input.typedNumber)) ||
      (input.typedNumber && !input.fields.makeChallan)
    ) {
      throw new RegisterError("invalid_request", 400);
    }
    const fields = input.fields;
    const companyId = fields.companyId;
    if (!data.companies.some((c) => c.id === companyId)) {
      throw new RegisterError("not_found", 404);
    }
    if (draftId && !consumeDraft(companyId, draftId, false)) {
      throw new RegisterError("not_found", 404);
    }
    const existingEntry = id ? records.get(id) : undefined;
    if (id && (!existingEntry || existingEntry.deletedAt !== null)) {
      throw new RegisterError("not_found", 404);
    }
    if (
      existingEntry &&
      existingEntry.record.companyId === companyId &&
      existingEntry.record.revision !== input.revision
    ) {
      throw new RegisterError("operation_revision_changed", 409);
    }
    const previous = existingEntry?.record ?? null;
    // What was deleted since the last save may stay where it already was.
    const worker =
      previous?.jobWorkerId === fields.jobWorkerId
        ? findMaster(fields.jobWorkerId)
        : data.masters.find(
            (m) => m.kind === "party" && m.id === fields.jobWorkerId,
          );
    const keptColors = new Set(previous?.lots.map((lot) => lot.colorId));
    const keptOrders = new Set(
      previous?.lots.flatMap((lot) =>
        lot.allocations.map((row) => row.orderId),
      ),
    );
    if (!worker || worker.kind !== "party") {
      throw new RegisterError("invalid_request", 400);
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
        throw new RegisterError("invalid_request", 400);
      }
    }

    const recordId = id ?? newRecordId();
    const now = new Date().toISOString();
    const existingLots = previous
      ? [...lots.values()].filter(
          (l) => l.recordId === recordId && l.deletedAt === null,
        )
      : [];
    const existingById = new Map(existingLots.map((l) => [l.id, l]));
    const ordersApi = getOrders();

    if (
      previous?.challanNo &&
      fields.makeChallan &&
      previous.typeId !== fields.typeId
    )
      throw new RegisterError("invalid_request", 400);
    const numbered = fields.makeChallan
      ? types.claim({
          company: companyId,
          recordId,
          typeId: fields.typeId ?? "",
          challanType: "job_work",
          date: fields.date,
          typed: input.typedNumber,
          previous: previous?.challanNo
            ? { ...previous, challanNo: previous.challanNo }
            : null,
        })
      : null;

    // Check typed + auto numbers and validate allocations.
    const lotNos = fillNumbers(
      companyId,
      LOT_COUNTER,
      fields.lots.map((lot) => lot.lotNo),
    );
    const boxNos = fillNumbers(
      companyId,
      JW_BOX_COUNTER,
      fields.lots.flatMap((lot) => lot.boxes.map((box) => box.boxNo)),
    );
    let boxAt = 0;
    const savedLots: JobWorkLotRecord[] = [];
    for (const [lotAt, lot] of fields.lots.entries()) {
      const lotId = lot.id && existingById.has(lot.id) ? lot.id : newRecordId();
      if (lot.colorId && !keptColors.has(lot.colorId)) {
        const col = data.masters.find(
          (m) => m.kind === "color" && m.id === lot.colorId,
        );
        if (!col) throw new RegisterError("invalid_request", 400);
      }
      const lotNo = lotNos.numbers[lotAt] ?? "";
      const boxes = lot.boxes.map((box) => ({
        ...box,
        boxNo: boxNos.numbers[boxAt++] ?? "",
      }));
      const resolvedAllocs = lot.allocations.map((alloc) => {
        const order = keptOrders.has(alloc.orderId)
          ? ordersApi.storedOrder(alloc.orderId)
          : ordersApi.findOrder(alloc.orderId);
        if (!order || order.companyId !== companyId) {
          throw new RegisterError("invalid_request", 400);
        }
        return {
          orderId: order.id,
          orderNo: order.orderNo,
          partyName: order.partyName,
          cones: alloc.cones,
        };
      });
      const { sentCones, sentKg } = computeLotTotals(boxes, fields.tareItems);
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

    assertLotNosFree(
      companyId,
      recordId,
      savedLots.map((lot) => lot.lotNo),
    );

    // Edit safety: cannot drop in-use lot or reduce cones below returned.
    const keptIds = new Set(savedLots.map((l) => l.id));
    for (const old of existingLots) {
      if (!keptIds.has(old.id) && lotIsInUse(old.id)) {
        throw new RegisterError("lot_in_use", 409);
      }
    }
    for (const lot of savedLots) {
      const retCones = lotReturns(lot.id).reduce(
        (sum, r) => sum + (r.cones ?? 0),
        0,
      );
      const sentBefore = existingById.get(lot.id)?.sentCones ?? retCones;
      if (
        lot.sentCones !== null &&
        lot.sentCones < Math.min(retCones, sentBefore)
      ) {
        throw new RegisterError("lot_in_use", 409);
      }
    }

    assertRejectsAvailable(
      companyId,
      new Set(
        [...lots.values()].flatMap((l) => (l.recordId === id ? l.id : [])),
      ),
      savedLots.flatMap((lot) => lot.redyeOf),
    );
    for (const lot of savedLots) {
      lot.redyeOf = lot.redyeOf.map((ref) => ({
        ...ref,
        lotNo: lots.get(ref.lotId)?.lotNo ?? ref.lotNo,
      }));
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
      typeId: fields.makeChallan ? fields.typeId : null,
      typeName: numbered?.typeName ?? "",
      tareItems: fields.tareItems,
      id: recordId,
      revision: (previous?.revision ?? 0) + 1,
      updatedAt: now,
      challanNo: numbered?.challanNo ?? null,
      financialYear: financialYearLabel(fields.date),
      reason: input.reason.trim(),
      lots: savedLots,
      ...jobWorkTotals(savedLots, fields.tareItems),
    });

    numbered?.commit();
    lotNos.commit();
    boxNos.commit();
    records.set(recordId, { record, deletedAt: null });
    for (const old of existingLots) {
      if (!keptIds.has(old.id)) lots.delete(old.id);
    }
    savedLots.forEach((lot, position) => {
      const old = existingById.get(lot.id);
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
        ...(old
          ? recalculateLotAfterSentChange(old, lot, lotReturns(lot.id), now)
          : { closedAt: null, lostCones: 0, lostKg: 0 }),
        rejectsRemovedCones: old?.rejectsRemovedCones ?? 0,
        updatedAt: now,
        deletedAt: null,
        allocations: lot.allocations.map((alloc) => ({
          orderId: alloc.orderId,
          cones: alloc.cones,
        })),
        redyeOf: [...conesByLot(lot.redyeOf)].map(([sourceLotId, cones]) => ({
          sourceLotId,
          cones,
        })),
      });
    });

    if (draftId) consumeDraft(companyId, draftId);
    return { id: recordId };
  }

  function recordReturn(
    companyId: string,
    lotId: string,
    input: Pick<JobWorkReturnCreate, "date"> & Partial<JobWorkReturnCreate>,
  ): { return: JobWorkReturnRecord; lot: JobWorkLotStateRecord } {
    const lot = ownLot(companyId, lotId);
    // Someone else returned it meanwhile; a second count would double it.
    if (lot.closedAt) throw new RegisterError("operation_revision_changed");
    assertLotSeen(lot, input.lotUpdatedAt);
    const now = new Date().toISOString();
    const fields = returnFields(input);
    const outcome = computeReturnOutcome(
      lot,
      lotReturns(lotId),
      { ...fields, rest: input.rest ?? "pending" },
      now,
    );
    const saved: DevReturn = {
      ...fields,
      id: newRecordId(),
      lotId,
      companyId,
      createdBy: data.user.id,
      createdAt: now,
    };
    returns.set(saved.id, saved);
    Object.assign(lot, outcome, { updatedAt: now });
    return { return: presentReturn(saved), lot: hydrateLot(lot, true) };
  }

  /** A return of the firm with the live lot it is on. */
  function ownReturn(companyId: string, returnId: string) {
    const saved = returns.get(returnId);
    if (!saved || saved.companyId !== companyId)
      throw new RegisterError("not_found", 404);
    return { saved, lot: ownLot(companyId, saved.lotId) };
  }

  function syncDeliveryChallan(
    companyId: string,
    recordId: string,
    rows: readonly {
      orderId: string | null;
      lotId: string | null;
      cones: string;
      grossKg: string;
      packingTareKg?: string;
      skipTareIds?: readonly string[];
      bags: string;
    }[],
    tareItems: Parameters<typeof challanRowWeights>[1],
    finishOrderIds: readonly string[],
    now: string,
  ) {
    for (const [key, del] of deliveryLines) {
      if (del.recordId === recordId) deliveryLines.delete(key);
    }
    for (const row of rows) {
      const weights = challanRowWeights(row, tareItems);
      const id = crypto.randomUUID();
      deliveryLines.set(id, {
        id,
        recordId,
        companyId,
        orderId: row.orderId,
        lotId: row.lotId,
        cones: row.cones ? Number(row.cones) : null,
        netKg: weights.netKg,
        deletedAt: null,
      });
    }
    syncFinishedOrders(companyId, recordId, finishOrderIds, now);
  }

  /** Only a live order can be finished. One the challan finished before its
   *  edit may have been deleted or cancelled since, and is left as it is. */
  function assertFinishable(
    companyId: string,
    finishOrderIds: readonly string[],
    finishedBefore: readonly string[],
  ) {
    for (const id of finishOrderIds) {
      const order = getOrders().findOrder(id);
      const open =
        order?.companyId === companyId && order.status !== "cancelled";
      if (!open && !finishedBefore.includes(id))
        throw new RegisterError("invalid_request", 400);
    }
  }

  function syncFinishedOrders(
    companyId: string,
    challanId: string,
    finishOrderIds: readonly string[],
    now: string,
  ) {
    const ordersApi = getOrders();
    const nextSet = new Set(finishOrderIds);
    for (const order of ordersApi.storedOrders(companyId)) {
      if (order.finishedBy === challanId && !nextSet.has(order.id)) {
        order.status = "open";
        order.statusReason = null;
        order.finishedBy = null;
        order.statusChangedAt = now;
        order.updatedAt = now;
        order.revision += 1;
      } else if (
        nextSet.has(order.id) &&
        order.status !== "cancelled" &&
        ordersApi.findOrder(order.id) &&
        (order.status !== "completed" || order.finishedBy !== challanId)
      ) {
        // An order already completed keeps the day and the reason it was given.
        if (order.status !== "completed") {
          order.status = "completed";
          order.statusReason = null;
          order.statusChangedAt = now;
        }
        order.finishedBy = challanId;
        order.updatedAt = now;
        order.revision += 1;
      }
    }
  }

  function setDeliveryLinesDeleted(recordId: string, deletedAt: string | null) {
    for (const del of deliveryLines.values()) {
      if (del.recordId === recordId) del.deletedAt = deletedAt;
    }
  }

  function reopenFinishedBy(companyId: string, challanId: string, now: string) {
    syncFinishedOrders(companyId, challanId, [], now);
  }

  function orderProgressFor({
    companyId,
    id: orderId,
    status,
    targetCones,
    targetKg,
  }: OrderRecord): OrderRowProgress {
    const orderLots = firmLots(companyId).filter((lot) =>
      lot.allocations.some((alloc) => alloc.orderId === orderId),
    );
    const orderDeliveries = [...deliveryLines.values()].filter(
      (del) =>
        del.companyId === companyId &&
        del.deletedAt === null &&
        del.orderId === orderId,
    );
    return computeOrderRowProgress(orderId, {
      orderedCones: targetCones,
      orderedKg: targetKg,
      status,
      lots: orderLots.map((lot) => ({
        ...lot,
        redyedFromCones: redyedFrom(lot.id),
        returns: lotReturns(lot.id),
      })),
      deliveries: orderDeliveries,
    });
  }

  /** Sent less returned, over the lots weighed both ways. */
  function orderWeightDiffKg(
    companyId: string,
    orderId: string,
  ): number | null {
    let sentKg: number | null = null;
    let returnedKg: number | null = null;
    for (const lot of firmLots(companyId)) {
      if (!lot.allocations.some((alloc) => alloc.orderId === orderId)) continue;
      const back = computeLotState(lot, lotReturns(lot.id)).returnedKg;
      if (lot.sentKg === null || back === null) continue;
      sentKg = (sentKg ?? 0) + lot.sentKg;
      returnedKg = (returnedKg ?? 0) + back;
    }
    return computeWeightDiffKg(sentKg, returnedKg);
  }

  function getLotNo(companyId: string, lotId: string): string | null {
    const lot = lots.get(lotId);
    if (!lot || lot.companyId !== companyId || lot.deletedAt !== null) {
      return null;
    }
    return lot.lotNo;
  }

  function recycleItems(companyId: string): RecycleItem[] {
    const companyName =
      data.companies.find((c) => c.id === companyId)?.name ?? null;
    return [...records.values()].flatMap(({ record, deletedAt }) =>
      deletedAt && record.companyId === companyId
        ? [jobWorkBinItem({ deletedAt, companyName }, record)]
        : [],
    );
  }

  /** A live lot number belongs to one lot of the firm. */
  function assertLotNosFree(
    companyId: string,
    recordId: string,
    lotNos: readonly string[],
  ): void {
    const wanted = new Set(lotNos.map(lotKey));
    if (
      wanted.size !== lotNos.length ||
      [...lots.values()].some(
        (lot) =>
          lot.companyId === companyId &&
          lot.deletedAt === null &&
          lot.recordId !== recordId &&
          wanted.has(lotKey(lot.lotNo)),
      )
    )
      throw new RegisterError("lot_number_taken", 409);
  }

  /** All of a record's lots together may take only what its sources have left. */
  function assertRejectsAvailable(
    companyId: string,
    ownLotIds: ReadonlySet<string>,
    redyeOf: readonly { lotId: string; cones: number }[],
  ): void {
    for (const [sourceId, cones] of conesByLot(redyeOf)) {
      const source = lots.get(sourceId);
      const rejected = lotReturns(sourceId).reduce(
        (sum, row) => sum + row.rejectedCones,
        0,
      );
      if (
        !source ||
        source.companyId !== companyId ||
        source.deletedAt !== null ||
        cones >
          rejected -
            redyedFrom(sourceId, ownLotIds) -
            source.rejectsRemovedCones
      )
        throw new RegisterError("rejects_changed", 409);
    }
  }

  function restoreRecord(id: string, companyId: string): boolean {
    const entry = records.get(id);
    if (!entry || !entry.deletedAt || entry.record.companyId !== companyId) {
      return false;
    }
    const recLots = [...lots.values()].filter((l) => l.recordId === id);
    assertLotNosFree(
      companyId,
      id,
      recLots.map((lot) => lot.lotNo),
    );
    assertRejectsAvailable(
      companyId,
      new Set(recLots.map((lot) => lot.id)),
      recLots.flatMap((lot) =>
        lot.redyeOf.map((ref) => ({
          lotId: ref.sourceLotId,
          cones: ref.cones,
        })),
      ),
    );
    entry.deletedAt = null;
    entry.record = {
      ...entry.record,
      revision: entry.record.revision + 1,
      updatedAt: new Date().toISOString(),
    };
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
        href: `/job-work?task=view:${record.id}`,
      });
    }
    return hits.slice(0, 6);
  }

  // ── Hono routes ─────────────────────────────────────────────────────────────

  const jobWorkApp = new Hono();
  jobWorkApp.onError((error, c) => {
    if (error instanceof RegisterError)
      return c.json({ error: error.code, ...error.detail }, error.status);
    throw error;
  });

  jobWorkApp.get("/next-numbers", (c) => {
    const query = companyQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    const company = query.data.company;
    return c.json({
      lot: peekCounter(company, LOT_COUNTER),
      jobBox: peekCounter(company, JW_BOX_COUNTER),
      deliveryBox: peekCounter(company, DC_BOX_COUNTER),
    });
  });

  jobWorkApp.get("/past-cones", (c) => {
    const query = pastConesQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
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
    return c.json({
      cones: usualCones(
        active.flatMap(({ record }) => record.lots),
        query.data.denier,
      ),
    });
  });

  jobWorkApp.get("/workers", (c) => {
    const query = companyQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    return c.json({
      workers: summarizeWorkers(
        firmLots(query.data.company).map((lot) => ({
          ...hydrateLot(lot),
          hasOrder: lot.allocations.length > 0,
        })),
      ),
    });
  });

  jobWorkApp.get("/rejects", (c) => {
    const query = companyQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_request" }, 400);
    return c.json({
      rejects: firmLots(query.data.company)
        .flatMap((lot) => rejectItem(hydrateLot(lot)))
        .sort(
          (a, b) =>
            b.date.localeCompare(a.date) || b.lotId.localeCompare(a.lotId),
        ),
    });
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
    const allFirm = firmLots(criteria.company);
    const idSet = criteria.ids?.length ? new Set(criteria.ids) : null;
    const base = allFirm
      .map((l) => hydrateLot(l, true))
      .filter((lot) => {
        if (idSet && !idSet.has(lot.id.toLowerCase())) return false;
        if (criteria.worker && lot.jobWorkerId !== criteria.worker)
          return false;
        if (criteria.first && lot.date < criteria.first) return false;
        if (criteria.last && lot.date > criteria.last) return false;
        if (
          criteria.order &&
          !lot.allocations.some((a) => a.orderId === criteria.order)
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
    const inState = (state: JobWorkLotStateRecord["state"]) =>
      base.filter((lot) => lot.state === state).length;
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
      summary:
        cursor || !canView(data.user, "job_work")
          ? null
          : {
              total: allFirm.length,
              count: filtered.length,
              openTotal: allFirm.filter((l) => l.closedAt === null).length,
              outCount: inState("out"),
              partialCount: inState("partial"),
              returnedCount: inState("returned"),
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
    const saved = saves.once(
      c.req.raw.headers,
      "job_work.return",
      { company, lotId: lotId.data, input: body.data },
      () => recordReturn(company, lotId.data, body.data).return.id,
    );
    // A repeat answers the return it made with the lot as it is now.
    const made = ownReturn(company, saved);
    return c.json(
      { return: presentReturn(made.saved), lot: hydrateLot(made.lot, true) },
      201,
    );
  });

  jobWorkApp.post("/returns", async (c) => {
    const body = jobWorkBulkReturnSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const company = c.req.query("company") ?? body.data.company;
    if (!company) return c.json({ error: "invalid_request" }, 400);
    const uniqueIds = [...new Set(body.data.lotIds)];
    for (const lotId of uniqueIds) ownLot(company, lotId);
    const returnIds: string[] = [];
    const lots = uniqueIds.map((lotId) => {
      const lot = ownLot(company, lotId);
      // A lot already closed gets no second return.
      if (lot.closedAt) return hydrateLot(lot, true);
      const made = recordReturn(company, lotId, { date: body.data.date });
      returnIds.push(made.return.id);
      return made.lot;
    });
    return c.json({ lots, returnIds }, 201);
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
    const { saved, lot } = ownReturn(company, returnId.data);
    const fields = returnFields(body.data);
    assertLotSeen(lot, body.data.lotUpdatedAt, sameReturn(saved, fields));
    Object.assign(saved, fields);
    const now = new Date().toISOString();
    Object.assign(
      lot,
      recalculateLotAfterReturnChange(
        lot,
        lotReturns(lot.id),
        now,
        body.data.rest,
      ),
      { updatedAt: now },
    );
    return c.json({ return: presentReturn(saved), lot: hydrateLot(lot, true) });
  });

  jobWorkApp.delete("/returns/:id", (c) => {
    const returnId = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!returnId.success || !query.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const { saved, lot } = ownReturn(query.data.company, returnId.data);
    returns.delete(saved.id);
    const now = new Date().toISOString();
    Object.assign(
      lot,
      recalculateLotAfterReturnDeleted(lot, lotReturns(lot.id), now),
      { updatedAt: now },
    );
    return c.json({ lot: hydrateLot(lot, true) });
  });

  jobWorkApp.post("/lots/:id/reopen", (c) => {
    const lotId = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!lotId.success || !query.success) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const lot = ownLot(query.data.company, lotId.data);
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
    const lot = ownLot(company, lotId.data);
    assertLotSeen(lot, body.data.lotUpdatedAt, sameAssignment(lot, body.data));
    if (body.data.colorId !== undefined) {
      if (
        body.data.colorId !== null &&
        body.data.colorId !== lot.colorId &&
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
      const kept = new Set(lot.allocations.map((row) => row.orderId));
      for (const alloc of body.data.allocations) {
        const order = kept.has(alloc.orderId)
          ? ordersApi.storedOrder(alloc.orderId)
          : ordersApi.findOrder(alloc.orderId);
        if (!order || order.companyId !== company) {
          return c.json({ error: "invalid_request" }, 400);
        }
      }
      lot.allocations = body.data.allocations.map((a) => ({
        orderId: a.orderId,
        cones: a.cones,
      }));
    }
    const now = new Date().toISOString();
    lot.updatedAt = now;
    const recEntry = records.get(lot.recordId);
    if (recEntry) {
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
                allocations: nameAllocations(lot.allocations),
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
    const lot = ownLot(company, lotId.data);
    saves.once(
      c.req.raw.headers,
      "job_work.rejects",
      { company, lotId: lot.id, input: body.data },
      () => {
        const removed = lot.rejectsRemovedCones + body.data.cones;
        if (
          removed < 0 ||
          body.data.cones > hydrateLot(lot).availableRejectsCones
        )
          throw new RegisterError("rejects_changed", 409);
        lot.rejectsRemovedCones = removed;
        lot.updatedAt = new Date().toISOString();
      },
    );
    return c.json({ lot: hydrateLot(lot, true) });
  });

  jobWorkApp.get("/records/operations/:id", (c) => {
    return c.json(
      saves.lookup(
        "job_work.save",
        c.req.param("id"),
        c.req.query("createdAt"),
      ),
    );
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
    const body: unknown = await c.req.json().catch(() => null);
    const result = saves.once(
      c.req.raw.headers,
      "job_work.save",
      { id: id.data, body },
      () => saveRecord(body, id.data),
    );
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
    return ordersApi.allActiveOrders(companyId).map((order) => {
      const progress = orderProgressFor(order);
      return {
        id: order.id,
        orderNo: order.orderNo,
        date: order.date,
        partyId: order.partyId,
        partyName: order.partyName,
        deliveryLocationId: order.deliveryLocationId,
        deliveryLocationAddress: order.deliveryLocationAddress,
        denier: order.denier,
        colorId: order.colorId,
        colorName: order.colorName,
        jobWorkerId: order.jobWorkerId,
        jobWorkerName: order.jobWorkerName,
        status: order.status,
        stage: computeOrderRowStage(order.status, progress),
        needs: orderRowNeeds(order.status, progress),
        progress,
      };
    });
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
    return [...matchedRecordIds].flatMap((recordId) => {
      const entry = records.get(recordId);
      return entry && entry.deletedAt === null
        ? [linkedRecord(entry.record)]
        : [];
    });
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
        if (criteria.sort === "party") {
          cmp = a.partyName
            .toLowerCase()
            .localeCompare(b.partyName.toLowerCase());
        } else {
          cmp = a.date.localeCompare(b.date);
        }
        return (
          dir * cmp ||
          (criteria.sort === "date" ? 0 : b.date.localeCompare(a.date)) ||
          b.id.localeCompare(a.id)
        );
      });
    const afterCursor = cursor
      ? filtered.filter((row) => {
          const dir = criteria.direction === "asc" ? 1 : -1;
          if (criteria.sort === "date") {
            const cmp = dir * row.date.localeCompare(cursor.date);
            if (cmp !== 0) return cmp > 0;
          } else if (criteria.sort === "party") {
            const aVal = row.partyName.toLowerCase();
            const bVal = cursor.value ?? "";
            const cmp = dir * aVal.localeCompare(bVal);
            if (cmp !== 0) return cmp > 0;
            if (row.date !== cursor.date) return row.date < cursor.date;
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
              ...(criteria.sort === "date"
                ? {}
                : {
                    value: last.partyName.toLowerCase(),
                  }),
            }
          : null,
      summary:
        cursor || !canView(data.user, "orders")
          ? null
          : { total: allRows.length, count: filtered.length, ...needCounts },
    });
  };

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
    records: readonly DevFlowRecord[];
    lots: readonly DevLot[];
    returns: readonly DevReturn[];
    deliveryLines: readonly DevDeliveryLine[];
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
    orderRowsHandler,
    peekCounter,
    fillNumbers,
    bumpCounterPast,
    assertFinishable,
    getLotNo,
    allRecords: (company: string) =>
      [...records.values()].filter(
        (entry) => entry.record.companyId === company,
      ),
    syncDeliveryChallan,
    setDeliveryLinesDeleted,
    reopenFinishedBy,
    orderProgressFor,
    orderWeightDiffKg,
    orderLinkedJobWork,
    recycleItems,
    restoreRecord,
    searchHits,
    saveRecord,
    recordReturn,
    exportState,
    replaceState,
  };
}
