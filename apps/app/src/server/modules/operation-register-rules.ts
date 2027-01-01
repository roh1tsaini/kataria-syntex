import type { ApiCode } from "@kataria-syntex/shared/errors";
import type { JobWorkRecord } from "@kataria-syntex/shared/job-work-flow";
import { financialYearLabel } from "@kataria-syntex/shared/print-format";
import {
  challanRowWeights,
  isEmptyChallan,
  roundKg,
  type ChallanNumberHolder,
} from "@kataria-syntex/shared/challan-core";
import {
  challanDraftFieldsSchema,
  challanDraftRecordSchema,
  type ChallanDraftFields,
  type ChallanDraftRecord,
  type ChallanFields,
  type ChallanRecord,
  type ChallanSave,
} from "@kataria-syntex/shared/challan";
import { NO_CHALLAN_LABEL } from "@kataria-syntex/shared/flow-core";
import type { OrderLinkedRecord } from "@kataria-syntex/shared/orders-core";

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
    (previous.typeId !== fields.typeId ||
      previous.challanType !== fields.challanType)
  ) {
    throw new RegisterError("challan_type_fixed", 400);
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

/** The kind of record a draft will become. */
export const draftKind = (fields: Pick<ChallanDraftFields, "challanType">) =>
  fields.challanType === "job_work" ? "job_work" : "challan";

/** A draft as it is stored, never an empty one. Every row ends with a key of its
 *  own. */
export function buildDraftRecord(
  fields: ChallanDraftFields,
  stored: Pick<
    ChallanDraftRecord,
    "companyId" | "id" | "revision" | "createdAt" | "updatedAt"
  >,
): ChallanDraftRecord {
  const parsed = challanDraftFieldsSchema.parse({
    ...fields,
    companyId: stored.companyId,
  });
  if (isEmptyChallan(parsed))
    throw new RegisterError("challan_draft_empty", 400);
  const seen = new Set<string>();
  const rows = parsed.rows.map((row) => {
    let key = row.key.trim();
    if (!key || seen.has(key)) key = crypto.randomUUID();
    seen.add(key);
    return { ...row, key };
  });
  return challanDraftRecordSchema.parse({ ...parsed, rows, ...stored });
}

/** A document as the order it belongs to lists it. */
export function linkedRecord(record: OperationRecord): OrderLinkedRecord {
  if ("challanType" in record)
    return {
      kind: "challan",
      id: record.id,
      date: record.date,
      number: record.challanNo,
      partyName: record.partyName,
      netKg: roundKg(Math.max(0, record.totalNetKg)),
      cones: Math.max(0, Math.round(record.totalCones)),
      status: record.challanType,
    };
  const number = (record.makeChallan && record.challanNo) || NO_CHALLAN_LABEL;
  return {
    kind: "job_work",
    id: record.id,
    date: record.date,
    number,
    partyName: record.jobWorkerName,
    netKg: roundKg(Math.max(0, record.totalNetKg ?? 0)),
    cones:
      record.totalCones === null
        ? null
        : Math.max(0, Math.round(record.totalCones)),
    status: number === NO_CHALLAN_LABEL ? NO_CHALLAN_LABEL : "Out",
  };
}
