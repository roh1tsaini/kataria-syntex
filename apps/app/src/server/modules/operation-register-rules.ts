import type { ApiCode } from "@kataria-syntex/shared/errors";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  challanRowWeights,
  roundKg,
  type ChallanNumberHolder,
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
    /** Sent beside the code, for a message that names a record. */
    public detail?: Record<string, unknown>,
  ) {
    super(code);
  }
}

/** Another challan already has the number. */
export class ChallanNumberTakenError extends RegisterError {
  constructor(holder: ChallanNumberHolder) {
    super("challan_number_taken", 409, { holder });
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
      (row) => (row.orderId ?? null) !== null || (row.lotId ?? null) !== null,
    )
  ) {
    throw new RegisterError("invalid_request", 400);
  }
}

export function buildChallanRecord(
  input: ChallanSave,
  previous: ChallanRecord | null,
  id: string,
  now: string,
  numbered: Pick<ChallanRecord, "challanNo" | "typeName">,
): ChallanRecord {
  const fields = input.fields;
  assertCustomChallanStandalone(fields);
  if (
    previous &&
    (!input.reason.trim() ||
      previous.typeId !== fields.typeId ||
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
    challanNo: numbered.challanNo,
    typeName: numbered.typeName,
    finishOrderIds: input.finishOrderIds ?? [],
    totalRows: fields.rows.length,
    totalBags: fields.rows.reduce((total, row) => total + Number(row.bags), 0),
    totalCones: fields.rows.reduce(
      (total, row) => total + Number(row.cones),
      0,
    ),
    totalGrossKg: roundKg(
      weights.reduce((total, row) => total + row.grossKg, 0),
    ),
    totalLessKg: roundKg(weights.reduce((total, row) => total + row.lessKg, 0)),
    totalNetKg: roundKg(weights.reduce((total, row) => total + row.netKg, 0)),
  };
}
