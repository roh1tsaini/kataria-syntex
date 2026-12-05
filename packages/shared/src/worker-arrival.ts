import {
  WORKER_ARRIVAL_CREATE_SCOPE,
  WORKER_ARRIVAL_UPDATE_SCOPE,
} from "./worker-arrival-core";
export * from "./worker-arrival-core";
import {
  array,
  boolean,
  iso,
  number,
  object,
  record,
  strictObject,
  string,
  uuid,
  enum as zEnum,
} from "zod";
import type { output as ZodOutput } from "zod";
import {
  workerReturnMeasurementsSchema,
  workerReturnContributionSchema,
  resolveWorkerReturn,
  workerReturnInputSchema,
} from "./worker-return";

const reference = string().trim().min(1).max(36).toLowerCase();
const note = (max: number) => string().trim().max(max).nullable();
const count = number().int().safe().nonnegative().nullable();
const revision = number().int().safe().positive();
const positiveKg = number()
  .finite()
  .min(0.001)
  .max(100_000_000)
  .refine((value) => {
    const grams = value * 1000;
    return (
      Math.abs(grams - Math.round(grams)) <=
      Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
    );
  }, "Use no more than three decimal places.");

const workerArrivalOutputInputSchema = strictObject({
  id: uuid().toLowerCase(),
  matchingStatus: zEnum(["matched", "needs_matching"]),
  recovered: boolean(),
  measurements: workerReturnMeasurementsSchema,
  gainKg: positiveKg.nullable().optional(),
  qcStatus: zEnum(["unchecked", "good", "failed"]),
  lotNo: note(40),
  denier: note(60),
  colorId: reference.nullable(),
  bags: count,
  cones: count,
  sourceLinks: array(
    strictObject({
      sendId: reference,
      netKg: positiveKg.nullable(),
      coneRelation: zEnum(["same", "changed", "unknown"]),
      cones: count,
    }),
  ).max(200),
}).superRefine((value, ctx) => {
  if (value.gainKg !== null && value.gainKg !== undefined) {
    if (value.measurements.netKg === null)
      ctx.addIssue({
        code: "custom",
        path: ["gainKg"],
        message: "Weigh the returned portion before recording gain yarn.",
      });
    else if (value.gainKg > value.measurements.netKg)
      ctx.addIssue({
        code: "custom",
        path: ["gainKg"],
        message: "Gain yarn kg cannot exceed the returned portion net weight.",
      });
  }
  if (value.matchingStatus === "matched" && value.sourceLinks.length === 0)
    ctx.addIssue({
      code: "custom",
      path: ["sourceLinks"],
      message: "Match an original send before releasing this portion.",
    });
  if (
    new Set(value.sourceLinks.map((link) => link.sendId)).size !==
    value.sourceLinks.length
  )
    ctx.addIssue({
      code: "custom",
      path: ["sourceLinks"],
      message: "Each original send can appear only once per portion.",
    });
});

export const workerArrivalCreateSchema = strictObject({
  id: uuid().toLowerCase(),
  companyId: reference,
  workerId: reference,
  date: iso.date(),
  challanNo: note(60),
  workerInvoiceNo: note(60).optional(),
  notes: note(1000),
  measurements: workerReturnMeasurementsSchema,
  outputs: array(workerArrivalOutputInputSchema).min(1).max(200),
}).superRefine((value, ctx) => {
  if (
    new Set(value.outputs.map((output) => output.id)).size !==
    value.outputs.length
  )
    ctx.addIssue({
      code: "custom",
      path: ["outputs"],
      message: "Each physical portion needs a unique reference.",
    });
  if (
    new Set(
      value.outputs.flatMap((output) =>
        output.sourceLinks.map((link) => link.sendId),
      ),
    ).size > 200
  )
    ctx.addIssue({
      code: "custom",
      path: ["outputs"],
      message: "Use at most 200 original sends in one arrival.",
    });
  if (
    value.outputs.reduce(
      (total, output) => total + output.sourceLinks.length,
      0,
    ) > 200
  )
    ctx.addIssue({
      code: "custom",
      path: ["outputs"],
      message: "Use at most 200 source links in one arrival.",
    });
});
export type WorkerArrivalInput = ZodOutput<typeof workerArrivalCreateSchema>;

/** First matching a portion is a new return even when another portion already matched this send. */
export function introducesOrdinaryWorkerReturn(
  before: WorkerArrivalInput | null,
  after: WorkerArrivalInput,
  sendId: string,
): boolean {
  return after.outputs.some((output) => {
    if (
      output.matchingStatus !== "matched" ||
      output.recovered ||
      !output.sourceLinks.some((link) => link.sendId === sendId)
    )
      return false;
    const previous = before?.outputs.find((item) => item.id === output.id);
    return (
      !previous ||
      previous.matchingStatus !== "matched" ||
      !previous.sourceLinks.some((link) => link.sendId === sendId)
    );
  });
}

/** First matching or filling missing measurements differs from correcting recorded evidence. */
export function requiresWorkerArrivalCorrectionReason(
  before: WorkerArrivalInput,
  after: WorkerArrivalInput,
): boolean {
  const replaced = (
    previous: WorkerArrivalInput["measurements"],
    next: WorkerArrivalInput["measurements"],
  ) =>
    (["grossKg", "tareKg", "netKg"] as const).some(
      (field) => previous[field] !== null && previous[field] !== next[field],
    );
  if (
    before.date !== after.date ||
    (before.challanNo !== null && before.challanNo !== after.challanNo) ||
    ((before.workerInvoiceNo ?? null) !== null &&
      (before.workerInvoiceNo ?? null) !== (after.workerInvoiceNo ?? null)) ||
    replaced(before.measurements, after.measurements)
  )
    return true;
  return before.outputs.some((previous) => {
    const next = after.outputs.find((output) => output.id === previous.id);
    if (!next || replaced(previous.measurements, next.measurements))
      return true;
    if (previous.recovered !== next.recovered) return true;
    if ((previous.gainKg ?? null) !== (next.gainKg ?? null)) return true;
    return (
      previous.matchingStatus === "matched" &&
      (next.matchingStatus !== "matched" ||
        previous.sourceLinks.length !== next.sourceLinks.length ||
        previous.sourceLinks.some((link) => {
          const replacement = next.sourceLinks.find(
            (item) => item.sendId === link.sendId,
          );
          return (
            !replacement ||
            (link.netKg !== null && link.netKg !== replacement.netKg) ||
            (link.cones !== null && link.cones !== replacement.cones) ||
            (link.coneRelation !== "unknown" &&
              link.coneRelation !== replacement.coneRelation)
          );
        }))
    );
  });
}

export const workerArrivalUpdateSchema = strictObject({
  arrival: workerArrivalCreateSchema,
  expectedRevision: revision,
  reason: note(1000),
});
export type WorkerArrivalUpdateInput = ZodOutput<
  typeof workerArrivalUpdateSchema
>;

export const workerArrivalRecordSchema = strictObject({
  arrival: workerArrivalCreateSchema,
  revision,
  createdBy: reference,
  updatedBy: reference,
  createdAt: iso.datetime(),
  updatedAt: iso.datetime(),
  sources: array(
    strictObject({
      sendId: reference,
      sourceBatchId: reference,
      ownerId: reference,
      ownerType: zEnum(["company", "party"]),
    }),
  ).max(200),
  batches: record(uuid(), reference.nullable()),
  matchingStatus: zEnum(["matched", "partially_matched", "needs_matching"]),
  contributions: array(workerReturnContributionSchema).max(200),
}).superRefine((value, ctx) => {
  const parsed = workerReturnInputSchema.safeParse({
    measurements: value.arrival.measurements,
    sources: value.sources.map(({ sendId, ownerId, ownerType }) => ({
      sendId,
      ownerId,
      ownerType,
    })),
    outputs: value.arrival.outputs.map(
      ({ id, matchingStatus, measurements, sourceLinks }) => ({
        id,
        matchingStatus,
        measurements,
        sourceLinks: sourceLinks.map(({ sendId, netKg }) => ({
          sendId,
          netKg,
        })),
      }),
    ),
  });
  if (!parsed.success) {
    ctx.addIssue({
      code: "custom",
      path: ["sources"],
      message: "Arrival sources and measurements must be consistent.",
    });
    return;
  }
  const resolved = resolveWorkerReturn(parsed.data);
  if (
    value.matchingStatus !== resolved.matchingStatus ||
    value.contributions.length !== resolved.contributions.length ||
    new Set(value.contributions.map((item) => item.sendId)).size !==
      value.contributions.length ||
    resolved.contributions.some(
      (item) =>
        !value.contributions.some(
          (actual) =>
            actual.sendId === item.sendId &&
            actual.knownNetKg === item.knownNetKg &&
            actual.hasUnknownWeight === item.hasUnknownWeight,
        ),
    )
  )
    ctx.addIssue({
      code: "custom",
      path: ["contributions"],
      message: "Arrival contributions must match the actual source evidence.",
    });
  const ids = Object.keys(value.batches);
  if (
    ids.length !== value.arrival.outputs.length ||
    value.arrival.outputs.some(
      (output) =>
        !Object.hasOwn(value.batches, output.id) ||
        (output.matchingStatus === "matched" &&
          value.batches[output.id] === null),
    )
  )
    ctx.addIssue({
      code: "custom",
      path: ["batches"],
      message: "Each matched portion must retain its single stock reference.",
    });
});
export type WorkerArrivalRecord = ZodOutput<typeof workerArrivalRecordSchema>;
export const workerArrivalEnvelopeSchema = strictObject({
  record: workerArrivalRecordSchema,
});

export const workerArrivalSaveResultSchema = strictObject({
  operationId: uuid(),
  record: workerArrivalRecordSchema,
});
export type WorkerArrivalSaveResult = ZodOutput<
  typeof workerArrivalSaveResultSchema
>;

export const workerArrivalCursorSchema = strictObject({
  date: iso.date(),
  id: uuid(),
  worker: string().min(1).max(250).optional(),
  edge: zEnum(["next", "prev"]).optional(),
});
export const workerArrivalListCriteriaSchema = object({
  q: string().trim().max(1000).optional(),
  sort: zEnum(["date", "worker"]).default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
});
export type WorkerArrivalListCriteria = ZodOutput<
  typeof workerArrivalListCriteriaSchema
>;
/** One request shape for the API route and the demo route. */
export const workerArrivalRegisterQuerySchema = strictObject({
  company: reference,
  beforeDate: iso.date().optional(),
  beforeId: uuid().optional(),
  beforeWorker: string().min(1).max(250).optional(),
  edge: zEnum(["next", "prev"]).optional(),
  ...workerArrivalListCriteriaSchema.shape,
}).refine(
  (query) =>
    (query.beforeDate === undefined) === (query.beforeId === undefined) &&
    Boolean(query.beforeWorker) ===
      Boolean(query.beforeId && query.sort === "worker") &&
    (query.edge === undefined || query.beforeId !== undefined),
);
export type WorkerArrivalRegisterQuery = ZodOutput<
  typeof workerArrivalRegisterQuerySchema
>;
export const workerArrivalListItemSchema = strictObject({
  id: uuid(),
  companyId: reference,
  workerId: reference,
  workerName: string().optional(),
  date: iso.date(),
  challanNo: note(60),
  workerInvoiceNo: note(60).optional(),
  notes: note(1000),
  netKg: number()
    .finite()
    .min(0.001)
    .max(Number.MAX_SAFE_INTEGER / 1000)
    .nullable(),
  revision,
  matchingStatus: zEnum(["matched", "partially_matched", "needs_matching"]),
  portionCount: number().int().min(1).max(200),
  pendingRecoveryPortionCount: number().int().min(0).max(200),
  uncheckedPortionCount: number().int().min(0).max(200),
  failedPortionCount: number().int().min(0).max(200),
});
export type WorkerArrivalListItem = ZodOutput<
  typeof workerArrivalListItemSchema
>;
/** Figures over every matching receipt, read once per request for the summary strip. */
export const workerArrivalsSummarySchema = strictObject({
  totalMatching: number().int().nonnegative(),
  netKg: number().nonnegative(),
  unweighedCount: number().int().nonnegative(),
  partlyMatchedCount: number().int().nonnegative(),
  needsMatchingCount: number().int().nonnegative(),
});
export type WorkerArrivalsSummary = ZodOutput<
  typeof workerArrivalsSummarySchema
>;
export const workerArrivalPageSchema = strictObject({
  arrivals: array(workerArrivalListItemSchema).max(50),
  nextCursor: workerArrivalCursorSchema.nullable(),
  prevCursor: workerArrivalCursorSchema.nullable().optional(),
  total: number().int().nonnegative().optional(),
  totalMatching: number().int().nonnegative().optional(),
  summary: workerArrivalsSummarySchema.optional(),
});
export type WorkerArrivalPage = ZodOutput<typeof workerArrivalPageSchema>;

/** A display total may sum actual weighed portions, without filling any missing portion or header. */
export function workerArrivalDisplayNetKg(
  combinedNetKg: number | null,
  portionNetKgs: readonly (number | null)[],
): number | null {
  if (combinedNetKg !== null) return combinedNetKg;
  if (!portionNetKgs.length || portionNetKgs.some((value) => value === null))
    return null;
  let grams = 0;
  for (const value of portionNetKgs) {
    if (value === null) return null;
    grams += Math.round(value * 1000);
  }
  if (!Number.isSafeInteger(grams)) throw new Error("invalid_arrival_total");
  return grams / 1000;
}
