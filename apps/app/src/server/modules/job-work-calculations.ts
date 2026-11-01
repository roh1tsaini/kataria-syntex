import {
  roundJobKg,
  type JobSend,
  type JobSendRow,
  type JobReceiptInput,
} from "@kataria-syntex/shared/job-work";

export class JobWorkError extends Error {
  constructor(
    public readonly code:
      | "invalid_job_work"
      | "stock_unavailable"
      | "job_work_conflict"
      | "not_found"
      | "stock_already_moved",
  ) {
    super(code);
  }
}

/** Cumulative rounding keeps all allocations in integer grams, including the last batch. */
export function splitJobWeight(totalKg: number, shares: number[]): number[] {
  const total = Math.round(totalKg * 1000);
  const sum = shares.reduce((a, b) => a + b, 0);
  let covered = 0;
  let assigned = 0;
  return shares.map((share) => {
    covered += share;
    const end = Math.round((total * covered) / sum);
    const result = (end - assigned) / 1000;
    assigned = end;
    if (result < 0.001) throw new JobWorkError("invalid_job_work");
    return result;
  });
}

export function jobConeBatches(
  cones: number | null,
  capacity: number | null,
): (number | null)[] {
  if (cones === null) return [null];
  const size = capacity ?? cones;
  if (Math.ceil(cones / size) > 200) throw new JobWorkError("invalid_job_work");
  return Array.from({ length: Math.ceil(cones / size) }, (_, i) =>
    Math.min(size, cones - i * size),
  );
}

export function receiptAllocation(
  send: JobSend,
  row: JobSendRow,
  input: JobReceiptInput["rows"][number],
) {
  const pendingGrams = Math.round((row.kg - row.coveredKg) * 1000);
  const pendingCones =
    row.cones === null ? null : row.cones - row.receivedCones;
  if (pendingGrams <= 0 || pendingCones === 0)
    throw new JobWorkError("job_work_conflict");
  let cones = input.cones;
  let grams: number;
  if (input.full) {
    if (pendingCones !== null && cones !== null && cones !== pendingCones)
      throw new JobWorkError("invalid_job_work");
    cones = pendingCones ?? cones;
    grams = pendingGrams;
  } else if (pendingCones !== null && row.cones !== null) {
    if (cones === null || cones > pendingCones)
      throw new JobWorkError("invalid_job_work");
    grams =
      cones === pendingCones
        ? pendingGrams
        : Math.round(
            (row.kg * 1000 * (row.receivedCones + cones)) / row.cones,
          ) - Math.round(row.coveredKg * 1000);
  } else {
    if (input.coveredKg === null) throw new JobWorkError("invalid_job_work");
    grams = Math.round(input.coveredKg * 1000);
  }
  if (grams < 1 || grams > pendingGrams)
    throw new JobWorkError("invalid_job_work");
  const coveredKg = grams / 1000;
  const returnedKg =
    input.returnedKg === null ? null : roundJobKg(input.returnedKg);
  if (returnedKg !== null && returnedKg < 0.001)
    throw new JobWorkError("invalid_job_work");
  const tubeKg =
    send.kgBasis === "includes_tubes" && send.tubeTare && cones !== null
      ? (cones * send.tubeTare.grams) / 1000
      : 0;
  // Unknown basis remains as supplied; it must never masquerade as a known net measurement.
  const stockKg =
    returnedKg === null ? coveredKg : roundJobKg(returnedKg - tubeKg);
  if (stockKg < 0.001) throw new JobWorkError("invalid_job_work");
  return { cones, coveredKg, returnedKg, stockKg };
}
