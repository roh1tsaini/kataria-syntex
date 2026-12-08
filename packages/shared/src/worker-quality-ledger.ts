import { array, boolean, number, object, string } from "zod";
import type { output as ZodOutput } from "zod";
import { roundJobKg } from "./job-work-core";

const id = string().trim().min(1).max(36);
const weight = number().finite().min(-100_000_000).max(100_000_000);

export function normalizeQualityKey(denier: string | null | undefined): string {
  const trimmed = denier?.trim() ?? "";
  return trimmed || "Unspecified";
}

export type WorkerQualityLedgerRow = {
  quality: string;
  openingKg: number;
  outKg: number;
  returnedKg: number;
  /**
   * Signed closing weight (Opening + Out - Returned); negative reflects
   * over-return. Null while any return on this quality has no weight yet,
   * because a missing weight is neither zero nor a guess.
   */
  closingKg: number | null;
  sendCount: number;
  /** Every return portion, weighed or not. */
  returnCount: number;
  unweighedReturnCount: number;
  overReturned: boolean;
};

export function computeWorkerQualityLedger(params: {
  openings: readonly { quality: string; openingKg: number }[];
  sends: readonly { quality: string | null | undefined; netKg: number }[];
  returns: readonly {
    quality: string | null | undefined;
    netKg: number | null;
  }[];
}): {
  rows: WorkerQualityLedgerRow[];
  totals: {
    openingKg: number;
    outKg: number;
    returnedKg: number;
    closingKg: number | null;
    unweighedReturnCount: number;
  };
} {
  const buckets = new Map<
    string,
    {
      quality: string;
      openingGrams: number;
      outGrams: number;
      returnedGrams: number;
      sendCount: number;
      returnCount: number;
      unweighedReturnCount: number;
    }
  >();

  const bucket = (rawQuality: string | null | undefined) => {
    const quality = normalizeQualityKey(rawQuality);
    const key = quality.toLowerCase();
    const existing = buckets.get(key);
    if (existing) return existing;
    const created = {
      quality,
      openingGrams: 0,
      outGrams: 0,
      returnedGrams: 0,
      sendCount: 0,
      returnCount: 0,
      unweighedReturnCount: 0,
    };
    buckets.set(key, created);
    return created;
  };

  for (const opening of params.openings) {
    bucket(opening.quality).openingGrams += Math.round(
      opening.openingKg * 1000,
    );
  }
  for (const send of params.sends) {
    const entry = bucket(send.quality);
    entry.outGrams += Math.round(send.netKg * 1000);
    entry.sendCount += 1;
  }
  for (const ret of params.returns) {
    const entry = bucket(ret.quality);
    if (ret.netKg === null) entry.unweighedReturnCount += 1;
    else entry.returnedGrams += Math.round(ret.netKg * 1000);
    entry.returnCount += 1;
  }

  let totalOpeningGrams = 0;
  let totalOutGrams = 0;
  let totalReturnedGrams = 0;
  let totalUnweighedReturnCount = 0;

  const rows: WorkerQualityLedgerRow[] = [...buckets.values()]
    .filter(
      (entry) =>
        entry.openingGrams !== 0 ||
        entry.outGrams !== 0 ||
        entry.returnedGrams !== 0 ||
        entry.sendCount > 0 ||
        entry.returnCount > 0,
    )
    .sort((left, right) => {
      if (left.quality === "Unspecified") return 1;
      if (right.quality === "Unspecified") return -1;
      return left.quality.localeCompare(right.quality);
    })
    .map((entry) => {
      const closingGrams =
        entry.openingGrams + entry.outGrams - entry.returnedGrams;
      totalOpeningGrams += entry.openingGrams;
      totalOutGrams += entry.outGrams;
      totalReturnedGrams += entry.returnedGrams;
      totalUnweighedReturnCount += entry.unweighedReturnCount;
      return {
        quality: entry.quality,
        openingKg: roundJobKg(entry.openingGrams / 1000),
        outKg: roundJobKg(entry.outGrams / 1000),
        returnedKg: roundJobKg(entry.returnedGrams / 1000),
        closingKg:
          entry.unweighedReturnCount > 0
            ? null
            : roundJobKg(closingGrams / 1000),
        sendCount: entry.sendCount,
        returnCount: entry.returnCount,
        unweighedReturnCount: entry.unweighedReturnCount,
        overReturned: entry.unweighedReturnCount === 0 && closingGrams < 0,
      };
    });

  return {
    rows,
    totals: {
      openingKg: roundJobKg(totalOpeningGrams / 1000),
      outKg: roundJobKg(totalOutGrams / 1000),
      returnedKg: roundJobKg(totalReturnedGrams / 1000),
      closingKg:
        totalUnweighedReturnCount > 0
          ? null
          : roundJobKg(
              (totalOpeningGrams + totalOutGrams - totalReturnedGrams) / 1000,
            ),
      unweighedReturnCount: totalUnweighedReturnCount,
    },
  };
}

export const workerQualityLedgerQuerySchema = object({
  company: id,
  workerId: id,
});
export type WorkerQualityLedgerQuery = ZodOutput<
  typeof workerQualityLedgerQuerySchema
>;

export const workerQualityLedgerRowSchema = object({
  quality: string(),
  openingKg: weight,
  outKg: number().finite().nonnegative(),
  returnedKg: number().finite().nonnegative(),
  closingKg: weight.nullable(),
  sendCount: number().int().nonnegative(),
  returnCount: number().int().nonnegative(),
  unweighedReturnCount: number().int().nonnegative(),
  overReturned: boolean(),
});

export const workerQualityLedgerResponseSchema = object({
  companyId: id,
  workerId: id,
  workerName: string(),
  rows: array(workerQualityLedgerRowSchema),
  totals: object({
    openingKg: weight,
    outKg: number().finite().nonnegative(),
    returnedKg: number().finite().nonnegative(),
    closingKg: weight.nullable(),
    unweighedReturnCount: number().int().nonnegative(),
  }),
});
export type WorkerQualityLedgerResponse = ZodOutput<
  typeof workerQualityLedgerResponseSchema
>;

export const workerQualityOpeningUpsertSchema = object({
  companyId: id,
  workerId: id,
  quality: string().trim().min(1).max(60),
  openingKg: weight,
});
export type WorkerQualityOpeningUpsertInput = ZodOutput<
  typeof workerQualityOpeningUpsertSchema
>;
