import { RAW_CREATE_OPERATION_SCOPE } from "./raw-material-core";
export * from "./raw-material-core";
import { z } from "zod";
import type { RawEntry } from "./business";
import {
  checkRawMeasurements,
  deriveRawNet,
  positiveRawMeasurementKg as weight,
  rawMeasurementKg as tareWeight,
  type RawMeasurements,
} from "./raw-measurements";

const identifier = z.string().trim().min(1).max(64);
const optionalIdentifier = identifier
  .nullish()
  .transform((value) => value ?? null);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const optionalWeight = weight.nullish().transform((value) => value ?? null);
const optionalTareWeight = tareWeight
  .nullish()
  .transform((value) => value ?? null);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const optionalCount = count.nullish().transform((value) => value ?? null);

/** Filling missing evidence differs from replacing an already known measurement. */
export function replacesKnownRawMeasurements(
  before: RawMeasurements,
  after: RawMeasurements,
): boolean {
  return (["netKg", "grossKg", "tareKg"] as const).some(
    (field) => before[field] !== null && before[field] !== after[field],
  );
}

const rawEntryInputFields = {
  date: z.iso.date(),
  supplierId: optionalIdentifier,
  ownerId: identifier,
  lotNo: text(40),
  netKg: optionalWeight,
  grossKg: optionalWeight,
  tareKg: optionalTareWeight,
  bags: optionalCount,
  cones: optionalCount,
  notes: text(1000),
  denier: text(60),
  challanNo: text(60),
};

/** Receipt writes and local fixtures share the API's calendar and stock precision. */
export const rawEntryInputSchema = z
  .object(rawEntryInputFields)
  .superRefine(checkRawMeasurements)
  .transform(deriveRawNet);

export const rawEntryCreateSchema = z
  .object({ ...rawEntryInputFields, companyId: identifier })
  .superRefine(checkRawMeasurements)
  .transform(deriveRawNet);
export type RawEntryInput = z.output<typeof rawEntryInputSchema>;

/** One stored raw receipt, exactly as the create route and receipt lookup return it. */
export const rawEntrySchema = z
  .object({
    id: z.string().min(1).max(64),
    date: z.iso.date(),
    supplierId: z.string().min(1).max(64).nullable(),
    supplierName: z.string().min(1).max(200).nullable(),
    ownerId: z.string().min(1).max(64),
    ownerType: z.enum(["company", "party"]),
    ownerName: z.string().min(1).max(200),
    lotNo: z.string().max(40).nullable(),
    netKg: weight.nullable(),
    grossKg: weight.nullable(),
    tareKg: tareWeight.nullable(),
    bags: count.nullable(),
    cones: count.nullable(),
    notes: z.string().max(1000).nullable(),
    denier: z.string().max(60).nullable(),
    challanNo: z.string().max(60).nullable(),
    createdAt: z.string().max(24),
  })
  .superRefine((value, ctx) => {
    checkRawMeasurements(value, ctx);
    if (value.netKg === null && value.grossKg !== null && value.tareKg !== null)
      ctx.addIssue({
        code: "custom",
        path: ["netKg"],
        message: "The saved net must record gross minus tare.",
      });
  }) satisfies z.ZodType<RawEntry>;

/** The body of a successful raw-material create and its stored receipt result. */
export const rawEntrySaveResultSchema = z.object({
  entry: rawEntrySchema,
}) satisfies z.ZodType<{ entry: RawEntry }>;

/** Receipt scope for raw-material create; another scope is not proof for this save. */

/**
 * Receipt lookup answer. `unknown` covers a missing, pending or other-scope
 * receipt and is not proof that a write failed.
 */
export const rawCreateOperationLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unknown") }),
  z.object({
    status: z.literal("committed"),
    scope: z.literal(RAW_CREATE_OPERATION_SCOPE),
    createdAt: z.string().min(1).max(64),
    result: rawEntrySaveResultSchema,
  }),
]);
