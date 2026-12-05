import { boolean, number, strictObject, enum as zEnum } from "zod";
import type { output as ZodOutput } from "zod";

function hasSafeGramPrecision(value: number): boolean {
  const grams = value * 1000;
  const roundedGrams = Math.round(grams);

  return (
    Number.isSafeInteger(roundedGrams) &&
    Math.abs(grams - roundedGrams) <=
      Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
  );
}

const nonnegativeKg = number()
  .finite()
  .min(0)
  .refine(hasSafeGramPrecision, "Use safe weights to three decimal places.");
const positiveKg = nonnegativeKg.min(0.001);
const signedKg = number()
  .finite()
  .refine(hasSafeGramPrecision, "Use safe weights to three decimal places.");

/** Aggregate measurements for one sent worker balance. */
export const workerBalanceInputSchema = strictObject({
  sentNetKg: positiveKg,
  receivedKnownNetKg: nonnegativeKg,
  unknownReturnCount: number().int().safe().min(0),
  settledMissingKnownNetKg: nonnegativeKg,
  unknownMissingSettlementCount: number().int().safe().min(0),
  closed: boolean(),
});
export type WorkerBalanceInput = ZodOutput<typeof workerBalanceInputSchema>;

/** Resolved worker quantities, with null for totals that cannot be known. */
export const workerBalanceResultSchema = strictObject({
  sentNetKg: positiveKg,
  receivedKnownNetKg: nonnegativeKg,
  unknownReturnCount: number().int().safe().min(0),
  settledMissingKnownNetKg: nonnegativeKg,
  unknownMissingSettlementCount: number().int().safe().min(0),
  closed: boolean(),
  receivedKg: nonnegativeKg.nullable(),
  pendingKg: nonnegativeKg.nullable(),
  varianceKg: signedKg.nullable(),
});
type WorkerBalanceResult = ZodOutput<typeof workerBalanceResultSchema>;

function toGrams(kg: number): number {
  return Math.round(kg * 1000);
}

function fromGrams(grams: number): number {
  return grams / 1000;
}

/** Resolve measured worker returns without inferring missing weights or closure. */
export function resolveWorkerBalance(
  input: WorkerBalanceInput,
): WorkerBalanceResult {
  const parsedInput = workerBalanceInputSchema.parse(input);
  const sentGrams = toGrams(parsedInput.sentNetKg);
  const receivedKnownGrams = toGrams(parsedInput.receivedKnownNetKg);
  const settledMissingKnownGrams = toGrams(
    parsedInput.settledMissingKnownNetKg,
  );
  const allReturnWeightsKnown = parsedInput.unknownReturnCount === 0;
  const allMissingSettlementsKnown =
    parsedInput.unknownMissingSettlementCount === 0;
  const receivedGrams = allReturnWeightsKnown ? receivedKnownGrams : null;
  const pendingAfterReturnsGrams = Math.max(0, sentGrams - receivedKnownGrams);
  const pendingGrams = parsedInput.closed
    ? 0
    : allReturnWeightsKnown && allMissingSettlementsKnown
      ? Math.max(0, pendingAfterReturnsGrams - settledMissingKnownGrams)
      : null;
  const varianceGrams =
    parsedInput.closed && allReturnWeightsKnown
      ? receivedKnownGrams - sentGrams
      : null;

  return workerBalanceResultSchema.parse({
    sentNetKg: fromGrams(sentGrams),
    receivedKnownNetKg: fromGrams(receivedKnownGrams),
    unknownReturnCount: parsedInput.unknownReturnCount,
    settledMissingKnownNetKg: fromGrams(settledMissingKnownGrams),
    unknownMissingSettlementCount: parsedInput.unknownMissingSettlementCount,
    closed: parsedInput.closed,
    receivedKg: receivedGrams === null ? null : fromGrams(receivedGrams),
    pendingKg: pendingGrams === null ? null : fromGrams(pendingGrams),
    varianceKg: varianceGrams === null ? null : fromGrams(varianceGrams),
  });
}

const coneCount = number().int().safe().min(0);

export const workerConeBalanceInputSchema = strictObject({
  sentCones: coneCount.nullable(),
  returnedCones: coneCount.nullable(),
  settledMissingCones: coneCount.nullable(),
  relation: zEnum(["same", "changed", "unknown"]),
  closed: boolean(),
});
type WorkerConeBalanceInput = ZodOutput<typeof workerConeBalanceInputSchema>;

/** Count comparisons require the same physical cones and complete counts. */
export function resolveWorkerConeBalance(input: WorkerConeBalanceInput): {
  comparable: boolean;
  pendingCones: number | null;
} {
  const value = workerConeBalanceInputSchema.parse(input);
  if (
    value.relation !== "same" ||
    value.sentCones === null ||
    value.returnedCones === null ||
    value.settledMissingCones === null
  )
    return { comparable: false, pendingCones: null };

  return {
    comparable: true,
    pendingCones: value.closed
      ? 0
      : Math.max(
          0,
          Math.max(0, value.sentCones - value.returnedCones) -
            value.settledMissingCones,
        ),
  };
}
