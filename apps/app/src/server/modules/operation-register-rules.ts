import type { ApiCode } from "@kataria-syntex/shared/errors";
import { isReservedSeriesCode } from "@kataria-syntex/shared/flow-core";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  challanRowWeights,
  roundKg3,
} from "@kataria-syntex/shared/challan-core";
import type {
  ChallanFields,
  ChallanRecord,
  ChallanSave,
} from "@kataria-syntex/shared/challan";

export class RegisterError extends Error {
  constructor(
    public code: ApiCode,
    public status: 400 | 404 | 409 = 409,
  ) {
    super(code);
  }
}

export type OperationRecord = ChallanRecord | JobWorkRecord;

/** Rejects any custom challan payload that tries to link an order or lot. */
export function assertCustomChallanStandalone(
  fields: Pick<ChallanFields, "challanType" | "rows">,
) {
  if (
    fields.challanType === "custom" &&
    fields.rows.some(
      (row) =>
        (row.orderId ?? null) !== null ||
        (row.orderLineId ?? null) !== null ||
        (row.lotId ?? null) !== null,
    )
  ) {
    throw new RegisterError("invalid_request", 400);
  }
}

/**
 * Reserved counter codes (`LOT`, `JWBOX`, `DCBOX`) cannot be used as a
 * challan series code.
 */
export function assertSeriesCodeAvailable(
  seriesCode: string,
  previousSeriesCode?: string,
) {
  if (isReservedSeriesCode(seriesCode) && previousSeriesCode !== seriesCode) {
    throw new RegisterError("invalid_request", 400);
  }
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
  const weights = fields.rows.map((row) =>
    challanRowWeights(row, fields.tareItems),
  );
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
    finishLineIds: input.finishLineIds ?? [],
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
