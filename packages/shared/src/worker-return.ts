import {
  array,
  boolean,
  number,
  strictObject,
  string,
  enum as zEnum,
} from "zod";
import type {
  RefinementCtx,
  input as ZodInput,
  output as ZodOutput,
} from "zod";

const MAX_RETURN_KG = 100_000_000;
const id = string().trim().min(1).max(36).toLowerCase();

function hasSafeGramPrecision(value: number): boolean {
  const grams = value * 1000;
  const roundedGrams = Math.round(grams);

  return (
    Number.isSafeInteger(roundedGrams) &&
    Math.abs(grams - roundedGrams) <=
      Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
  );
}

const positiveKg = number()
  .finite()
  .min(0.001)
  .max(MAX_RETURN_KG)
  .refine(hasSafeGramPrecision, "Use no more than three decimal places.");
const tareKg = number()
  .finite()
  .min(0)
  .max(MAX_RETURN_KG)
  .refine(hasSafeGramPrecision, "Use no more than three decimal places.");
const nonnegativeAggregateKg = number()
  .finite()
  .min(0)
  .refine(hasSafeGramPrecision, "Use safe weights to three decimal places.");

type MeasurementValues = {
  grossKg: number | null;
  tareKg: number | null;
  netKg: number | null;
};

function toGrams(kg: number): number {
  return Math.round(kg * 1000);
}

function fromGrams(grams: number): number {
  return grams / 1000;
}

function measurementIssue(value: MeasurementValues) {
  const netGrams = value.netKg === null ? null : toGrams(value.netKg);

  if (value.grossKg !== null && value.tareKg !== null) {
    const measuredNetGrams = toGrams(value.grossKg) - toGrams(value.tareKg);

    if (measuredNetGrams < 1)
      return { field: "tareKg", message: "Tare must be below gross." };
    if (netGrams !== null && netGrams !== measuredNetGrams)
      return { field: "netKg", message: "Net must equal gross minus tare." };
  } else if (
    value.grossKg !== null &&
    netGrams !== null &&
    toGrams(value.grossKg) < netGrams
  ) {
    return { field: "grossKg", message: "Gross can't be below net." };
  }

  return null;
}

/** Actual arrival or output measurements; net is derived only from gross and tare. */
export const workerReturnMeasurementsSchema = strictObject({
  grossKg: positiveKg.nullable(),
  tareKg: tareKg.nullable(),
  netKg: positiveKg.nullable(),
})
  .superRefine((value, ctx) => {
    const issue = measurementIssue(value);
    if (issue)
      ctx.addIssue({
        code: "custom",
        path: [issue.field],
        message: issue.message,
      });
  })
  .transform((value) => ({
    ...value,
    netKg:
      value.netKg ??
      (value.grossKg !== null && value.tareKg !== null
        ? fromGrams(toGrams(value.grossKg) - toGrams(value.tareKg))
        : null),
  }));

const workerReturnSourceSchema = strictObject({
  sendId: id,
  ownerId: id,
  ownerType: zEnum(["company", "party"]),
});

const workerReturnSourceLinkSchema = strictObject({
  sendId: id,
  netKg: positiveKg.nullable(),
});

const workerReturnOutputSchema = strictObject({
  id,
  matchingStatus: zEnum(["needs_matching", "matched"]),
  measurements: workerReturnMeasurementsSchema,
  sourceLinks: array(workerReturnSourceLinkSchema).max(200),
});

const workerReturnBaseSchema = strictObject({
  measurements: workerReturnMeasurementsSchema,
  sources: array(workerReturnSourceSchema).max(200),
  outputs: array(workerReturnOutputSchema).min(1).max(200),
});

function addIssue(
  ctx: RefinementCtx,
  path: PropertyKey[],
  message: string,
): void {
  ctx.addIssue({ code: "custom", path, message });
}

function effectiveLinkWeights(
  output: ZodOutput<typeof workerReturnOutputSchema>,
): Array<{ sendId: string; netGrams: number | null }> {
  return output.sourceLinks.map((link) => ({
    sendId: link.sendId,
    netGrams:
      link.netKg !== null
        ? toGrams(link.netKg)
        : output.matchingStatus === "matched" &&
            output.sourceLinks.length === 1 &&
            output.measurements.netKg !== null
          ? toGrams(output.measurements.netKg)
          : null,
  }));
}

/** One physical arrival, with normalized source and output measurements. */
export const workerReturnInputSchema = workerReturnBaseSchema.superRefine(
  (value, ctx) => {
    const sourceById = new Map(
      value.sources.map((source) => [source.sendId, source]),
    );
    const sourceIds = new Set<string>();
    const outputIds = new Set<string>();
    const usedSourceIds = new Set<string>();
    let knownOutputGrams = 0;
    let allOutputWeightsKnown = true;
    let knownLinkGrams = 0;
    let allLinkWeightsKnown = true;

    for (const [sourceIndex, source] of value.sources.entries()) {
      if (sourceIds.has(source.sendId))
        addIssue(
          ctx,
          ["sources", sourceIndex, "sendId"],
          "Duplicate source send.",
        );
      sourceIds.add(source.sendId);
    }

    for (const [outputIndex, output] of value.outputs.entries()) {
      if (outputIds.has(output.id))
        addIssue(ctx, ["outputs", outputIndex, "id"], "Duplicate output id.");
      outputIds.add(output.id);

      const outputNetKg = output.measurements.netKg;
      if (outputNetKg === null) {
        allOutputWeightsKnown = false;
      } else {
        knownOutputGrams += toGrams(outputNetKg);
      }

      if (
        output.matchingStatus === "matched" &&
        output.sourceLinks.length === 0
      )
        addIssue(
          ctx,
          ["outputs", outputIndex, "sourceLinks"],
          "A matched output needs at least one source link.",
        );

      const linkedSendIds = new Set<string>();
      const linkedOwners: Array<{ ownerId: string; ownerType: string }> = [];
      let knownOutputLinkGrams = 0;
      let allOutputLinksKnown = true;

      for (const [linkIndex, link] of output.sourceLinks.entries()) {
        const linkPath = ["outputs", outputIndex, "sourceLinks", linkIndex];
        if (linkedSendIds.has(link.sendId))
          addIssue(ctx, [...linkPath, "sendId"], "Duplicate source link.");
        linkedSendIds.add(link.sendId);

        const source = sourceById.get(link.sendId);
        if (!source) {
          addIssue(ctx, [...linkPath, "sendId"], "Source send does not exist.");
        } else {
          usedSourceIds.add(link.sendId);
          if (
            !linkedOwners.some(
              (owner) =>
                owner.ownerId === source.ownerId &&
                owner.ownerType === source.ownerType,
            )
          )
            linkedOwners.push({
              ownerId: source.ownerId,
              ownerType: source.ownerType,
            });
        }

        const effectiveNetGrams =
          link.netKg !== null
            ? toGrams(link.netKg)
            : output.matchingStatus === "matched" &&
                output.sourceLinks.length === 1 &&
                outputNetKg !== null
              ? toGrams(outputNetKg)
              : null;

        if (effectiveNetGrams === null) {
          allLinkWeightsKnown = false;
          allOutputLinksKnown = false;
        } else {
          knownLinkGrams += effectiveNetGrams;
          knownOutputLinkGrams += effectiveNetGrams;
        }

        if (
          outputNetKg !== null &&
          output.matchingStatus === "matched" &&
          output.sourceLinks.length === 1 &&
          link.netKg !== null &&
          toGrams(link.netKg) !== toGrams(outputNetKg)
        )
          addIssue(
            ctx,
            [...linkPath, "netKg"],
            "A single-source link must equal its output net.",
          );
      }

      if (linkedOwners.length > 1)
        addIssue(
          ctx,
          ["outputs", outputIndex, "sourceLinks"],
          "One output cannot combine different owners.",
        );

      if (outputNetKg !== null) {
        const outputGrams = toGrams(outputNetKg);
        if (knownOutputLinkGrams > outputGrams)
          addIssue(
            ctx,
            ["outputs", outputIndex, "sourceLinks"],
            "Known source contributions cannot exceed output net.",
          );
        if (
          output.matchingStatus === "matched" &&
          allOutputLinksKnown &&
          knownOutputLinkGrams !== outputGrams
        )
          addIssue(
            ctx,
            ["outputs", outputIndex, "sourceLinks"],
            "Known source contributions must equal output net.",
          );
      }

      if (output.matchingStatus === "needs_matching")
        allLinkWeightsKnown = false;
    }

    for (const [sourceIndex, source] of value.sources.entries())
      if (!usedSourceIds.has(source.sendId))
        addIssue(
          ctx,
          ["sources", sourceIndex, "sendId"],
          "Every source must be linked to an output.",
        );

    const headerNetKg = value.measurements.netKg;
    if (headerNetKg !== null) {
      const headerGrams = toGrams(headerNetKg);
      if (knownOutputGrams > headerGrams)
        addIssue(
          ctx,
          ["outputs"],
          "Known output weights cannot exceed arrival net.",
        );
      if (allOutputWeightsKnown && knownOutputGrams !== headerGrams)
        addIssue(
          ctx,
          ["outputs"],
          "Known output weights must equal arrival net.",
        );

      if (knownLinkGrams > headerGrams)
        addIssue(
          ctx,
          ["outputs"],
          "Known source contributions cannot exceed arrival net.",
        );
      if (allLinkWeightsKnown && knownLinkGrams !== headerGrams)
        addIssue(
          ctx,
          ["outputs"],
          "Known source contributions must equal arrival net.",
        );
    }
  },
);

export type WorkerReturnInput = ZodInput<typeof workerReturnInputSchema>;
type WorkerReturn = ZodOutput<typeof workerReturnInputSchema>;

export const workerReturnContributionSchema = strictObject({
  sendId: id,
  knownNetKg: nonnegativeAggregateKg,
  hasUnknownWeight: boolean(),
});
export type WorkerReturnContribution = ZodOutput<
  typeof workerReturnContributionSchema
>;

type WorkerReturnResolution = WorkerReturn & {
  matchingStatus: "matched" | "partially_matched" | "needs_matching";
  contributions: WorkerReturnContribution[];
};

/** Resolve known net returns without proportional or complement allocation. */
export function resolveWorkerReturn(
  input: WorkerReturnInput,
): WorkerReturnResolution {
  const parsed = workerReturnInputSchema.parse(input);
  const matchedOutputs = parsed.outputs.filter(
    (output) => output.matchingStatus === "matched",
  );
  const matchingStatus =
    matchedOutputs.length === parsed.outputs.length
      ? "matched"
      : matchedOutputs.length === 0
        ? "needs_matching"
        : "partially_matched";
  const sourceTotals = new Map<
    string,
    { knownGrams: number; hasUnknownWeight: boolean }
  >();

  for (const output of matchedOutputs) {
    for (const link of effectiveLinkWeights(output)) {
      const total = sourceTotals.get(link.sendId) ?? {
        knownGrams: 0,
        hasUnknownWeight: false,
      };

      if (link.netGrams === null) total.hasUnknownWeight = true;
      else total.knownGrams += link.netGrams;
      sourceTotals.set(link.sendId, total);
    }
  }

  if (
    matchingStatus === "matched" &&
    parsed.sources.length === 1 &&
    parsed.measurements.netKg !== null
  ) {
    const source = parsed.sources[0];
    if (source)
      return {
        ...parsed,
        matchingStatus,
        contributions: [
          workerReturnContributionSchema.parse({
            sendId: source.sendId,
            knownNetKg: parsed.measurements.netKg,
            hasUnknownWeight: false,
          }),
        ],
      };
  }

  return {
    ...parsed,
    matchingStatus,
    contributions: [...sourceTotals].map(([sendId, total]) => {
      return workerReturnContributionSchema.parse({
        sendId,
        knownNetKg: fromGrams(total.knownGrams),
        hasUnknownWeight: total.hasUnknownWeight,
      });
    }),
  };
}
