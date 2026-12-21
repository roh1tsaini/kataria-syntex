import type { ApiCode } from "@kataria-syntex/shared/errors";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  challanRecordSchema,
  jobWorkReceiveRecordSchema,
  jobWorkSendRecordSchema,
  packingRecordSchema,
} from "@kataria-syntex/shared/packing-challan";
import {
  challanRowWeights,
  packingBoxWeights,
  packingTotals,
  roundKg3,
} from "@kataria-syntex/shared/packing-challan-core";
import type {
  ChallanFields,
  ChallanRecord,
  ChallanSave,
  JobWorkReceiveRecord,
  JobWorkReceiveSave,
  JobWorkSendRecord,
  JobWorkSendSave,
  PackingRecord,
  PackingSave,
} from "@kataria-syntex/shared/packing-challan";
import type { OperationKind } from "@kataria-syntex/shared/packing-challan-core";

export class RegisterError extends Error {
  constructor(
    public code: ApiCode,
    public status: 400 | 404 | 409 = 409,
  ) {
    super(code);
  }
}

export type OperationRecord =
  PackingRecord | ChallanRecord | JobWorkSendRecord | JobWorkReceiveRecord;

/** Custom challans are standalone documents with no stock or order links. */
export function isStandaloneCustomChallan(record: unknown): boolean {
  return (
    typeof record === "object" &&
    record !== null &&
    "challanType" in record &&
    record.challanType === "custom"
  );
}

export type PackingGoodTotals = {
  totalBoxes: number;
  totalCones: number;
  totalGrossKg: number;
  totalLessKg: number;
  totalNetKg: number;
  rejectBoxes: number;
  rejectNetKg: number;
};

/** Good-only packing totals from the box rows, excluding reject boxes. */
export function goodPackingTotals(
  record: Pick<PackingRecord, "boxes" | "tubeGrams" | "boxGrams">,
): PackingGoodTotals {
  return packingTotals(record.boxes, record.tubeGrams, record.boxGrams);
}

/**
 * Rewrites a stored packing record's totals from its box rows so older
 * records whose stored totals included reject boxes still read correctly.
 */
export function normalizePackingRecord(record: PackingRecord): PackingRecord {
  const totals = goodPackingTotals(record);
  return {
    ...record,
    totalBoxes: totals.totalBoxes,
    rejectBoxes: totals.rejectBoxes,
    rejectNetKg: totals.rejectNetKg,
    totalCones: totals.totalCones,
    totalGrossKg: totals.totalGrossKg,
    totalLessKg: totals.totalLessKg,
    totalNetKg: totals.totalNetKg,
  };
}

/** Rejects any custom challan payload that tries to link stock or an order. */
export function assertCustomChallanStandalone(
  fields: Pick<ChallanFields, "challanType" | "orderId" | "orderNo" | "rows">,
) {
  if (
    fields.challanType === "custom" &&
    ((fields.orderId ?? null) !== null ||
      (fields.orderNo ?? "") !== "" ||
      fields.rows.some((row) => row.sourceBatchId !== null))
  ) {
    throw new RegisterError("invalid_request", 400);
  }
}

const RESERVED_SERIES_CODES = new Set(["RT1"]);

/**
 * RT1 was the removed Return series. Existing legacy records keep their stored
 * series for reading, but no new document or settings row may use it.
 */
export function assertSeriesCodeAvailable(
  seriesCode: string,
  previousSeriesCode?: string,
) {
  if (
    RESERVED_SERIES_CODES.has(seriesCode) &&
    previousSeriesCode !== seriesCode
  ) {
    throw new RegisterError("invalid_request", 400);
  }
}

/**
 * Which locked batches one document consumes, including legacy custom challan
 * rows so a stale custom allocation can be released.
 */
export function stockNeedsForRelease(record: OperationRecord | null) {
  const needs = new Map<string, number>();
  if (!record) return needs;
  const rows = "challanType" in record || "sendNo" in record ? record.rows : [];
  const tare = "challanType" in record ? record : undefined;
  for (const row of rows) {
    if (!row.sourceBatchId) continue;
    needs.set(
      row.sourceBatchId,
      roundKg3(
        (needs.get(row.sourceBatchId) ?? 0) +
          challanRowWeights(row, tare).netKg,
      ),
    );
  }
  return needs;
}

/**
 * Which locked batches one document consumes. Packing boxes are outputs, not
 * allocations, so only delivery challan rows and job-work send rows count
 * here. Custom challans are standalone and consume no stock.
 */
export function stockNeeds(record: OperationRecord | null) {
  if (isStandaloneCustomChallan(record)) return new Map<string, number>();
  return stockNeedsForRelease(record);
}

export function stockAllocation(
  batch: {
    kg: number | null;
    allocatedKg: number;
    quantityReviewRequired: number;
    allMaterialMoved: number;
  },
  previous: number,
  next: number,
) {
  const allocation = roundKg3(batch.allocatedKg - previous + next);
  if (
    allocation < 0 ||
    (next > previous &&
      (batch.kg === null ||
        batch.quantityReviewRequired ||
        batch.allMaterialMoved ||
        allocation > batch.kg))
  ) {
    throw new RegisterError("operation_stock_unavailable");
  }
  return allocation;
}

export async function buildPackingRecord(
  input: PackingSave,
  existing: PackingRecord | null,
  id: string,
  now: string,
  next: (count: number) => Promise<number>,
): Promise<PackingRecord> {
  const fields = input.fields;
  const previous = new Map(existing?.boxes.map((box) => [box.key, box]));
  const needed = fields.boxes.filter((box) => !previous.has(box.key)).length;
  let sequence = needed ? await next(needed) : 0;
  const boxes = fields.boxes.map((box) => {
    const old = previous.get(box.key);
    return {
      ...box,
      boxNo: old?.boxNo ?? `BOX-${sequence++}`,
      batchId: old?.batchId ?? crypto.randomUUID(),
    };
  });
  const totals = packingTotals(boxes, fields.tubeGrams, fields.boxGrams);
  return {
    ...fields,
    financialYear: financialYearLabel(fields.date),
    boxes,
    id,
    updatedAt: now,
    revision: (existing?.revision ?? 0) + 1,
    totalBoxes: totals.totalBoxes,
    rejectBoxes: totals.rejectBoxes,
    rejectNetKg: totals.rejectNetKg,
    totalCones: totals.totalCones,
    totalGrossKg: totals.totalGrossKg,
    totalLessKg: totals.totalLessKg,
    totalNetKg: totals.totalNetKg,
  };
}

export function buildChallanRecord(
  input: ChallanSave,
  previous: ChallanRecord | null,
  id: string,
  now: string,
  number: string,
): ChallanRecord {
  const fields = input.fields;
  assertCustomChallanStandalone(fields);
  assertSeriesCodeAvailable(fields.seriesCode, previous?.seriesCode);
  if (
    previous &&
    (!input.reason.trim() ||
      previous.seriesCode !== fields.seriesCode ||
      previous.challanType !== fields.challanType)
  ) {
    throw new RegisterError("operation_challan_reason_required", 400);
  }
  const weights = fields.rows.map((row) => challanRowWeights(row, fields));
  return {
    ...fields,
    financialYear:
      previous?.financialYear ||
      financialYearLabel(previous?.date ?? fields.date),
    id,
    updatedAt: now,
    revision: (previous?.revision ?? 0) + 1,
    reason: input.reason.trim(),
    challanNo: number,
    totalRows: fields.rows.length,
    totalBags: fields.rows.reduce((total, row) => total + Number(row.bags), 0),
    totalCones: fields.rows.reduce(
      (total, row) => total + Number(row.cones),
      0,
    ),
    totalGrossKg: roundKg3(
      weights.reduce((total, row) => total + row.grossKg, 0),
    ),
    totalLessKg: roundKg3(
      weights.reduce((total, row) => total + row.lessKg, 0),
    ),
    totalNetKg: roundKg3(weights.reduce((total, row) => total + row.netKg, 0)),
  };
}

export function buildJobWorkSendRecord(
  input: JobWorkSendSave,
  previous: JobWorkSendRecord | null,
  id: string,
  now: string,
  number: string,
): JobWorkSendRecord {
  const fields = input.fields;
  const weights = fields.rows.map((row) => challanRowWeights(row));
  return jobWorkSendRecordSchema.parse({
    ...fields,
    // Closing has its own action; an ordinary edit keeps the closed state.
    closedManually: previous?.closedManually ?? fields.closedManually,
    financialYear: previous?.financialYear || financialYearLabel(fields.date),
    id,
    updatedAt: now,
    revision: (previous?.revision ?? 0) + 1,
    reason: input.reason.trim(),
    sendNo: number,
    totalRows: fields.rows.length,
    totalBags: fields.rows.reduce((total, row) => total + Number(row.bags), 0),
    totalCones: fields.rows.reduce(
      (total, row) => total + Number(row.cones),
      0,
    ),
    totalGrossKg: roundKg3(
      weights.reduce((total, row) => total + row.grossKg, 0),
    ),
    totalLessKg: roundKg3(
      weights.reduce((total, row) => total + row.lessKg, 0),
    ),
    totalNetKg: roundKg3(weights.reduce((total, row) => total + row.netKg, 0)),
  });
}

export async function buildJobWorkReceiveRecord(
  input: JobWorkReceiveSave,
  previous: JobWorkReceiveRecord | null,
  id: string,
  now: string,
  number: string,
  nextBoxNo: (count: number) => Promise<number>,
): Promise<JobWorkReceiveRecord> {
  const fields = input.fields;
  const previousRows = new Map(previous?.rows.map((row) => [row.key, row]));
  const missingBoxNo = fields.rows.filter(
    (row) =>
      fields.alreadyPacked && !row.boxNo && !previousRows.get(row.key)?.boxNo,
  ).length;
  let sequence = missingBoxNo ? await nextBoxNo(missingBoxNo) : 0;
  const rows = fields.rows.map((row) => {
    const old = previousRows.get(row.key);
    return {
      ...row,
      boxNo:
        row.boxNo ||
        old?.boxNo ||
        (fields.alreadyPacked ? `BOX-${sequence++}` : ""),
      batchId: fields.alreadyPacked
        ? (old?.batchId ?? crypto.randomUUID())
        : null,
    };
  });
  const weights = rows.map((row) =>
    packingBoxWeights(row, fields.tubeGrams, fields.boxGrams),
  );
  if (fields.alreadyPacked) {
    const boxNos = rows.flatMap((row) => (row.boxNo ? [row.boxNo] : []));
    if (new Set(boxNos).size !== boxNos.length) {
      throw new RegisterError("invalid_request", 400);
    }
  }
  return jobWorkReceiveRecordSchema.parse({
    ...fields,
    rows,
    financialYear: previous?.financialYear || financialYearLabel(fields.date),
    id,
    updatedAt: now,
    revision: (previous?.revision ?? 0) + 1,
    reason: input.reason.trim(),
    receiveNo: number,
    totalRows: rows.length,
    totalBags: rows.reduce((total, row) => total + Number(row.bags), 0),
    totalCones: weights.reduce((total, row) => total + row.cones, 0),
    totalGoodKg: roundKg3(
      weights.reduce(
        (total, row, index) =>
          rows[index]?.isReject ? total : total + row.netKg,
        0,
      ),
    ),
    totalRejectKg: roundKg3(
      weights.reduce(
        (total, row, index) =>
          rows[index]?.isReject ? total + row.netKg : total,
        0,
      ),
    ),
    totalGrossKg: roundKg3(
      weights.reduce((total, row) => total + row.grossKg, 0),
    ),
    totalLessKg: roundKg3(
      weights.reduce((total, row) => total + row.lessKg, 0),
    ),
    totalNetKg: roundKg3(weights.reduce((total, row) => total + row.netKg, 0)),
  });
}

export function restoreOperationSnapshot(
  kind: OperationKind,
  live: OperationRecord,
  rawSnapshot: string,
  version: number,
  now: string,
): OperationRecord {
  let parsedSnapshot: unknown;
  try {
    parsedSnapshot = JSON.parse(rawSnapshot);
  } catch {
    throw new RegisterError("invalid_request", 400);
  }
  if (kind === "packing" && "boxes" in live) {
    const parsed = packingRecordSchema.safeParse(parsedSnapshot);
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    const normalized = normalizePackingRecord(parsed.data);
    return {
      ...normalized,
      id: live.id,
      companyId: live.companyId,
      financialYear:
        normalized.financialYear || financialYearLabel(normalized.date),
      revision: live.revision + 1,
      updatedAt: now,
    };
  }
  if (kind === "challan" && "challanNo" in live) {
    const parsed = challanRecordSchema.safeParse(parsedSnapshot);
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    assertCustomChallanStandalone(parsed.data);
    return {
      ...parsed.data,
      id: live.id,
      companyId: live.companyId,
      challanNo: live.challanNo,
      seriesCode: live.seriesCode,
      challanType: live.challanType,
      financialYear: live.financialYear || financialYearLabel(live.date),
      revision: live.revision + 1,
      updatedAt: now,
      reason: `Restored version ${version}`,
    };
  }
  if (kind === "job_work_send" && "sendNo" in live) {
    const parsed = jobWorkSendRecordSchema.safeParse(parsedSnapshot);
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    return {
      ...parsed.data,
      id: live.id,
      companyId: live.companyId,
      sendNo: live.sendNo,
      closedManually: live.closedManually,
      financialYear: live.financialYear || financialYearLabel(live.date),
      revision: live.revision + 1,
      updatedAt: now,
      reason: `Restored version ${version}`,
    };
  }
  if (kind === "job_work_receive" && "receiveNo" in live) {
    const parsed = jobWorkReceiveRecordSchema.safeParse(parsedSnapshot);
    if (!parsed.success) throw new RegisterError("invalid_request", 400);
    return {
      ...parsed.data,
      id: live.id,
      companyId: live.companyId,
      receiveNo: live.receiveNo,
      financialYear: live.financialYear || financialYearLabel(live.date),
      revision: live.revision + 1,
      updatedAt: now,
      reason: `Restored version ${version}`,
    };
  }
  throw new RegisterError("invalid_request", 400);
}
