import { RAW_CREATE_OPERATION_SCOPE } from "./raw-material-core";
export * from "./raw-material-core";
import { z } from "zod";
import type { RawEntry, RawEntryKind } from "./business";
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
export const rawEntryKindSchema = z.enum(["receipt", "opening_stock"]);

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
  entryKind: rawEntryKindSchema
    .optional()
    .transform((value): RawEntryKind => value ?? "receipt"),
  date: z.iso.date(),
  supplierId: optionalIdentifier,
  ownerId: identifier,
  lotNo: text(40),
  netKg: optionalWeight,
  grossKg: optionalWeight,
  tareKg: optionalTareWeight,
  bags: optionalCount,
  eachBagKg: optionalWeight,
  cones: optionalCount,
  boxes: optionalCount,
  notes: text(1000),
  denier: text(60),
  doNo: text(60),
  challanNo: text(60),
  invoiceNo: text(60),
  creditNoteWithStock: z
    .boolean()
    .nullish()
    .transform((value) => Boolean(value)),
};

function refineRawEntryInput(
  value: RawMeasurements & {
    bags: number | null;
    eachBagKg: number | null;
  },
  ctx: z.RefinementCtx,
) {
  checkRawMeasurements(value, ctx);
  if (value.eachBagKg !== null && (value.bags === null || value.bags < 1)) {
    ctx.addIssue({
      code: "custom",
      path: ["eachBagKg"],
      message: "Enter at least 1 bag when setting each-bag weight.",
    });
  }
  if (
    value.netKg === null &&
    (value.grossKg === null || value.tareKg === null) &&
    value.bags !== null &&
    value.bags > 0 &&
    value.eachBagKg !== null
  ) {
    const derivedBagKg =
      Math.round(value.bags * Math.round(value.eachBagKg * 1000)) / 1000;
    if (derivedBagKg > 100_000_000) {
      ctx.addIssue({
        code: "custom",
        path: ["eachBagKg"],
        message: "Total bag weight exceeds 100,000,000 kg.",
      });
    }
  }
}

function normalizeRawEntryInput<
  T extends RawMeasurements & {
    entryKind: RawEntryKind;
    supplierId: string | null;
    bags: number | null;
    eachBagKg: number | null;
    doNo: string | null;
    challanNo: string | null;
    invoiceNo: string | null;
    creditNoteWithStock: boolean;
  },
>(value: T): T {
  const withGrossTare = deriveRawNet(value);
  let netKg = withGrossTare.netKg;
  if (
    netKg === null &&
    (value.grossKg === null || value.tareKg === null) &&
    value.bags !== null &&
    value.bags > 0 &&
    value.eachBagKg !== null
  ) {
    netKg = Math.round(value.bags * Math.round(value.eachBagKg * 1000)) / 1000;
  }
  if (value.entryKind === "opening_stock") {
    return {
      ...withGrossTare,
      netKg,
      supplierId: null,
      doNo: null,
      challanNo: null,
      invoiceNo: null,
      creditNoteWithStock: false,
    };
  }
  return { ...withGrossTare, netKg };
}

/** Receipt writes and local fixtures share the API's calendar and stock precision. */
export const rawEntryInputSchema = z
  .object(rawEntryInputFields)
  .superRefine(refineRawEntryInput)
  .transform(normalizeRawEntryInput);

export const rawEntryCreateSchema = z
  .object({ ...rawEntryInputFields, companyId: identifier })
  .superRefine(refineRawEntryInput)
  .transform(normalizeRawEntryInput);
export type RawEntryInput = z.output<typeof rawEntryInputSchema>;

/** One stored raw receipt, exactly as the create route and receipt lookup return it. */
export const rawEntrySchema = z
  .object({
    id: z.string().min(1).max(64),
    entryKind: rawEntryKindSchema,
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
    eachBagKg: weight.nullable(),
    cones: count.nullable(),
    boxes: count.nullable(),
    notes: z.string().max(1000).nullable(),
    denier: z.string().max(60).nullable(),
    doNo: z.string().max(60).nullable(),
    challanNo: z.string().max(60).nullable(),
    invoiceNo: z.string().max(60).nullable(),
    creditNoteWithStock: z.boolean(),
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
  z.object({
    status: z.literal("not_saved"),
    scope: z.literal(RAW_CREATE_OPERATION_SCOPE),
    id: z
      .string()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    createdAt: z.string().min(1).max(64),
  }),
]);
