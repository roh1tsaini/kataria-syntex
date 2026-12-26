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
import { hasAtMostThreeDecimals, weightPrecisionError } from "./weight";

/**
 * The list metadata lives in the Zod-free `master-kinds` module. It stays
 * re-exported here for the demo API scripts that read every master symbol from
 * this module.
 */
export { MASTER_LISTS, type MasterKind } from "./master-kinds";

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
    "Enter a 15-character GSTIN.",
  );
const email = optionalText(254).refine(
  (s) => !s || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
  "Enter a valid email address",
);
/** One phone rule for party mobile and every entry of the company phone list. */
const phonePattern = /^\+?[\d ()-]{7,24}$/;
const validPhone = (s: string) => !s || phonePattern.test(s);
const phones = array(
  string().trim().max(24).refine(validPhone, "Enter a valid phone number."),
)
  .max(10, "Keep at most 10 phone numbers.")
  .default([])
  .transform((rows) => {
    const seen = new Set<string>();
    return rows.filter((row) => {
      if (!row) return false;
      const key = row.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });
const mobile = optionalText(24).refine(
  validPhone,
  "Enter a valid mobile number.",
);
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
  title: string().trim().min(1, "Enter an address title.").max(120),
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
      const seenTitles = new Map<string, number>();
      rows.forEach((row, index) => {
        if (seenIds.has(row.id)) {
          ctx.addIssue({
            code: "custom",
            path: [index, "id"],
            message: "Each address must be separate.",
          });
        }
        seenIds.add(row.id);
        const key = row.title.trim().toLowerCase();
        if (!key) return;
        if (seenTitles.has(key)) {
          ctx.addIssue({
            code: "custom",
            path: [index, "title"],
            message: "Address titles must be unique.",
          });
        } else {
          seenTitles.set(key, index);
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
export type MasterRecord = MasterInput & { id: string };
/** A full Party payload, delivery locations included. */
export type PartyMasterInput = ZodInfer<typeof partySchema>;

/**
 * Quick-add Party creation from a shared entry picker: a name plus an
 * optional first address with its title. When an address is provided without
 * a title, the title defaults to "Main".
 */
export const quickAddPartySchema = object({
  name,
  deliveryAddressTitle: optionalText(120),
  deliveryAddress: optionalText(1000),
});
export type QuickAddPartyBody = ZodInfer<typeof quickAddPartySchema>;

/**
 * Builds the Party input for a quick-add. A nonblank address becomes the
 * party's only address, created inside the same save as the party itself;
 * `newLocationId` supplies that address's id.
 */
export function quickAddPartyInput(
  body: QuickAddPartyBody,
  newLocationId: () => string,
): PartyMasterInput {
  const address = body.deliveryAddress;
  const title = body.deliveryAddressTitle || "Main";
  return partySchema.parse({
    kind: "party",
    name: body.name,
    locations: address ? [{ id: newLocationId(), title, address }] : [],
  });
}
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
