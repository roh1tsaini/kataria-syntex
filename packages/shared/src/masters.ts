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
import type { HistoryKind } from "./business";
import type { MasterKind } from "./master-kinds";
import {
  MASTER_NAME_MAX_LENGTH,
  TARE_APPLIES_TO,
  TARE_APPLIES_TO_LABELS,
} from "./master-normalize";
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
const positiveCount = number()
  .int()
  .positive()
  .max(1_000_000)
  .nullable()
  .default(null);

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
const partySchema = object({
  kind: literal("party"),
  name,
  address: optionalText(1000),
  gstin,
  mobile,
  locations: array(
    object({
      id: string().trim().min(1).max(36),
      address: string().trim().min(1, "Enter a delivery address.").max(1000),
    }),
  )
    .max(50)
    .default([])
    .refine(
      (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
      "Each location must be separate.",
    ),
  jobWorker: object({
    alertDays: positiveCount,
  })
    .nullable()
    .default(null),
  city: optionalText(60),
  state: optionalText(60),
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
export type PartyMasterRecord = PartyMasterInput & { id: string };

/**
 * Quick-add Party creation from a shared entry picker: a name plus an
 * optional first delivery address. Empty or omitted keeps a zero-location
 * party; the general address field is never touched.
 */
export const quickAddPartySchema = object({
  name,
  deliveryAddress: optionalText(1000),
});
export type QuickAddPartyBody = ZodInfer<typeof quickAddPartySchema>;

/**
 * Builds the Party input for a quick-add. A nonblank delivery address becomes
 * the party's only location, created inside the same save as the party
 * itself; `newLocationId` supplies that location's id.
 */
export function quickAddPartyInput(
  body: QuickAddPartyBody,
  newLocationId: () => string,
): PartyMasterInput {
  const address = body.deliveryAddress;
  return partySchema.parse({
    kind: "party",
    name: body.name,
    locations: address ? [{ id: newLocationId(), address }] : [],
  });
}
export type MasterVersion = {
  version: number;
  kind: HistoryKind;
  byName: string;
  at: string;
  data: MasterInput;
  before?: MasterInput | null;
};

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

/** Search fields shared by phone and wide master lists. */
export function masterSearchText(record: MasterRecord): string[] {
  switch (record.kind) {
    case "company":
      return [
        record.name,
        record.address,
        record.gstin,
        record.pan,
        ...record.phones,
        record.email,
        record.website,
      ];
    case "party":
      return [
        record.name,
        record.address,
        record.gstin,
        record.mobile,
        record.city,
        record.state,
        ...record.locations.flatMap((row) => [row.address]),
      ];
    case "color":
      return [record.name];
    case "tare_item":
      return [
        record.name,
        `${record.weightKg ?? 0} kg`,
        TARE_APPLIES_TO_LABELS[record.appliesTo],
      ];
    case "quality":
      return [record.name];
  }
}
