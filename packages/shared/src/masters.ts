import {
  array,
  discriminatedUnion,
  literal,
  number,
  object,
  string,
  enum as zEnum,
} from "zod";
import type { infer as ZodInfer } from "zod";
import type { MasterKind } from "./master-kinds";
import { MASTER_NAME_MAX_LENGTH, TARE_APPLIES_TO } from "./master-normalize";
import { PHONE_INCOMPLETE_MESSAGE, toPhone } from "./phone";
import { hasAtMostThreeDecimals, weightPrecisionError } from "./weight";

export {
  normalizeMasterNameKey,
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
  tareItemFormulaKg,
  type TareAppliesTo,
} from "./master-normalize";

export const masterKindSchema = zEnum([
  "company",
  "party",
  "color",
  "quality",
  "tare_item",
]);
/** The one master-name rule: the form field, this schema and the routes share it. */
export const masterNameSchema = string()
  .trim()
  .min(1, "Enter a name.")
  .max(MASTER_NAME_MAX_LENGTH);
const name = masterNameSchema;
const optionalText = (max: number) => string().trim().max(max).default("");
const gstin = optionalText(15)
  .transform((s) => s.toUpperCase())
  .refine(
    (s) => !s || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s),
    "Enter a 15-character GST number.",
  );
const email = optionalText(254).refine(
  (s) => !s || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
  "Enter a valid email address",
);
/** One phone rule for party mobile and every entry of the company phone list. */
const optionalPhone = string()
  .trim()
  .max(24)
  .refine((s) => !s || toPhone(s) !== null, PHONE_INCOMPLETE_MESSAGE)
  .transform((s) => (s ? (toPhone(s) ?? "") : ""));
const phones = array(optionalPhone)
  .max(10, "Keep at most 10 phone numbers.")
  .default([])
  .transform((rows) => {
    const seen = new Set<string>();
    return rows.filter((row) => {
      if (!row || seen.has(row)) return false;
      seen.add(row);
      return true;
    });
  });
const mobile = optionalPhone.default("");
export const companySchema = object({
  kind: literal("company"),
  name,
  address: optionalText(1000),
  phones,
  email,
  website: optionalText(254),
  gstin,
  pan: optionalText(10)
    .transform((s) => s.toUpperCase())
    .refine(
      (s) => !s || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s),
      "Enter a 10-character PAN.",
    ),
});
export const partyLocationSchema = object({
  id: string().trim().min(1).max(36),
  address: string().trim().min(1, "Enter an address.").max(1000),
});
export type PartyLocation = ZodInfer<typeof partyLocationSchema>;

const partySchema = object({
  kind: literal("party"),
  name,
  gstin,
  mobile,
  locations: array(partyLocationSchema)
    .max(50)
    .default([])
    .superRefine((rows, ctx) => {
      const seenIds = new Set<string>();
      const seenAddresses = new Map<string, number>();
      rows.forEach((row, index) => {
        if (seenIds.has(row.id)) {
          ctx.addIssue({
            code: "custom",
            path: [index, "id"],
            message: "Each address must be separate.",
          });
        }
        seenIds.add(row.id);
        const key = row.address.trim().toLowerCase();
        if (!key) return;
        if (seenAddresses.has(key)) {
          ctx.addIssue({
            code: "custom",
            path: [index, "address"],
            message: "Each address must be different.",
          });
        } else {
          seenAddresses.set(key, index);
        }
      });
    }),
});
export const colorMasterInputSchema = object({
  kind: literal("color"),
  name,
});
const qualitySchema = object({
  kind: literal("quality"),
  name,
});
const tareSchema = object({
  kind: literal("tare_item"),
  name,
  // Blank is allowed and reads as 0 kg; zero is a valid weight too.
  weightKg: number()
    .nonnegative("Enter a weight of zero or more.")
    .max(100_000, "Enter a weight up to 100000 kg.")
    .refine(hasAtMostThreeDecimals, weightPrecisionError())
    .nullable()
    .default(null),
  appliesTo: zEnum(TARE_APPLIES_TO).default("cone"),
});

export const masterInputSchema = discriminatedUnion("kind", [
  companySchema,
  partySchema,
  colorMasterInputSchema,
  qualitySchema,
  tareSchema,
]);
export type MasterInput = ZodInfer<typeof masterInputSchema>;
/** Who added and last changed a record, and when. Null before it was kept. */
export type RecordActivity = {
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
};
export type MasterRecord = MasterInput & {
  id: string;
  activity?: RecordActivity;
};
/** A full Party payload, delivery locations included. */
export type PartyMasterInput = ZodInfer<typeof partySchema>;

export function newMaster(kind: MasterKind): MasterInput {
  if (kind === "company")
    return masterInputSchema.parse({
      kind,
      name: "Untitled",
      phones: [],
      email: "",
      website: "",
    });
  return masterInputSchema.parse({ kind, name: "Untitled" });
}
