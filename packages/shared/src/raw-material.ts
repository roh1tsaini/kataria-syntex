import { RAW_CREATE_OPERATION_SCOPE } from "./raw-material-core";
export * from "./raw-material-core";
import {
  boolean,
  discriminatedUnion,
  iso,
  literal,
  number,
  object,
  string,
  enum as zEnum,
} from "zod";
import type { RefinementCtx, output as ZodOutput, ZodType } from "zod";
import type { RawEntry, RawEntryKind } from "./business";
import {
  checkRawMeasurements,
  deriveRawNet,
  positiveRawMeasurementKg as weight,
  rawMeasurementKg as tareWeight,
  type RawMeasurements,
} from "./raw-measurements";

const identifier = string().trim().min(1).max(64);
const optionalIdentifier = identifier
  .nullish()
  .transform((value) => value ?? null);
const text = (max: number) =>
  string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const optionalWeight = weight.nullish().transform((value) => value ?? null);
const optionalTareWeight = tareWeight
  .nullish()
  .transform((value) => value ?? null);
const count = number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const optionalCount = count.nullish().transform((value) => value ?? null);
export const rawEntryKindSchema = zEnum(["receipt", "opening_stock"]);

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
  date: iso.date(),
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
  creditNoteWithStock: boolean()
    .nullish()
    .transform((value) => Boolean(value)),
};

function refineRawEntryInput(
  value: RawMeasurements & {
    bags: number | null;
    eachBagKg: number | null;
  },
  ctx: RefinementCtx,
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
export const rawEntryInputSchema = object(rawEntryInputFields)
  .superRefine(refineRawEntryInput)
  .transform(normalizeRawEntryInput);

export const rawEntryCreateSchema = object({
  ...rawEntryInputFields,
  companyId: identifier,
})
  .superRefine(refineRawEntryInput)
  .transform(normalizeRawEntryInput);
export type RawEntryInput = ZodOutput<typeof rawEntryInputSchema>;

/** One stored raw receipt, exactly as the create route and receipt lookup return it. */
export const rawEntrySchema = object({
  id: string().min(1).max(64),
  entryKind: rawEntryKindSchema,
  date: iso.date(),
  supplierId: string().min(1).max(64).nullable(),
  supplierName: string().min(1).max(200).nullable(),
  ownerId: string().min(1).max(64),
  ownerType: zEnum(["company", "party"]),
  ownerName: string().min(1).max(200),
  lotNo: string().max(40).nullable(),
  netKg: weight.nullable(),
  grossKg: weight.nullable(),
  tareKg: tareWeight.nullable(),
  bags: count.nullable(),
  eachBagKg: weight.nullable(),
  cones: count.nullable(),
  boxes: count.nullable(),
  notes: string().max(1000).nullable(),
  denier: string().max(60).nullable(),
  doNo: string().max(60).nullable(),
  challanNo: string().max(60).nullable(),
  invoiceNo: string().max(60).nullable(),
  creditNoteWithStock: boolean(),
  createdAt: string().max(24),
}).superRefine((value, ctx) => {
  checkRawMeasurements(value, ctx);
  if (value.netKg === null && value.grossKg !== null && value.tareKg !== null)
    ctx.addIssue({
      code: "custom",
      path: ["netKg"],
      message: "The saved net must record gross minus tare.",
    });
}) satisfies ZodType<RawEntry>;

/** The body of a successful raw-material create and its stored receipt result. */
export const rawEntrySaveResultSchema = object({
  entry: rawEntrySchema,
}) satisfies ZodType<{ entry: RawEntry }>;

/** Receipt scope for raw-material create; another scope is not proof for this save. */

/**
 * Receipt lookup answer. `unknown` covers a missing, pending or other-scope
 * receipt and is not proof that a write failed.
 */
export const rawCreateOperationLookupSchema = discriminatedUnion("status", [
  object({ status: literal("unknown") }),
  object({
    status: literal("committed"),
    scope: literal(RAW_CREATE_OPERATION_SCOPE),
    createdAt: string().min(1).max(64),
    result: rawEntrySaveResultSchema,
  }),
  object({
    status: literal("not_saved"),
    scope: literal(RAW_CREATE_OPERATION_SCOPE),
    id: string().regex(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    ),
    createdAt: string().min(1).max(64),
  }),
]);
