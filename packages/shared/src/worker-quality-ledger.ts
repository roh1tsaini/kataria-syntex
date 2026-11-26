import { z } from "zod";
import { roundJobKg } from "./job-work-core";

const id = z.string().trim().min(1).max(36);
const weight = z.number().finite().min(-100_000_000).max(100_000_000);

export function normalizeQualityKey(denier: string | null | undefined): string {
  const trimmed = denier?.trim() ?? "";
  return trimmed || "Unspecified";
}

export type WorkerQualityLedgerRow = {
  quality: string;
  openingKg: number;
  outKg: number;
  returnedKg: number;
  /** Signed closing weight (Opening + Out - Returned); negative reflects over-return. */
  closingKg: number;
  sendCount: number;
  returnCount: number;
  overReturned: boolean;
};

export function computeWorkerQualityLedger(params: {
  openings: readonly { quality: string; openingKg: number }[];
  sends: readonly { quality: string | null | undefined; netKg: number }[];
  returns: readonly { quality: string | null | undefined; netKg: number }[];
}): {
  rows: WorkerQualityLedgerRow[];
  totals: {
    openingKg: number;
    outKg: number;
    returnedKg: number;
    closingKg: number;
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
    entry.returnedGrams += Math.round(ret.netKg * 1000);
    entry.returnCount += 1;
  }

  let totalOpeningGrams = 0;
  let totalOutGrams = 0;
  let totalReturnedGrams = 0;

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
      return {
        quality: entry.quality,
        openingKg: roundJobKg(entry.openingGrams / 1000),
        outKg: roundJobKg(entry.outGrams / 1000),
        returnedKg: roundJobKg(entry.returnedGrams / 1000),
        closingKg: roundJobKg(closingGrams / 1000),
        sendCount: entry.sendCount,
        returnCount: entry.returnCount,
        overReturned: closingGrams < 0,
      };
    });

  return {
    rows,
    totals: {
      openingKg: roundJobKg(totalOpeningGrams / 1000),
      outKg: roundJobKg(totalOutGrams / 1000),
      returnedKg: roundJobKg(totalReturnedGrams / 1000),
      closingKg: roundJobKg(
        (totalOpeningGrams + totalOutGrams - totalReturnedGrams) / 1000,
      ),
    },
  };
}

export const workerQualityLedgerQuerySchema = z.object({
  company: id,
  workerId: id,
});
export type WorkerQualityLedgerQuery = z.output<
  typeof workerQualityLedgerQuerySchema
>;

export const workerQualityLedgerRowSchema = z.object({
  quality: z.string(),
  openingKg: weight,
  outKg: z.number().finite().nonnegative(),
  returnedKg: z.number().finite().nonnegative(),
  closingKg: weight,
  sendCount: z.number().int().nonnegative(),
  returnCount: z.number().int().nonnegative(),
  overReturned: z.boolean(),
});

export const workerQualityLedgerResponseSchema = z.object({
  companyId: id,
  workerId: id,
  workerName: z.string(),
  rows: z.array(workerQualityLedgerRowSchema),
  totals: z.object({
    openingKg: weight,
    outKg: z.number().finite().nonnegative(),
    returnedKg: z.number().finite().nonnegative(),
    closingKg: weight,
  }),
});
export type WorkerQualityLedgerResponse = z.output<
  typeof workerQualityLedgerResponseSchema
>;

export const workerQualityOpeningUpsertSchema = z.object({
  companyId: id,
  workerId: id,
  quality: z.string().trim().min(1).max(60),
  openingKg: weight,
});
export type WorkerQualityOpeningUpsertInput = z.output<
  typeof workerQualityOpeningUpsertSchema
>;
