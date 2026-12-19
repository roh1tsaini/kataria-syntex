import {
  array,
  boolean,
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
import { MASTER_NAME_MAX_LENGTH } from "./master-normalize";

/**
 * The in-house worker identity and the list metadata live in the Zod-free
 * `master-kinds` module. They stay re-exported here for the demo API scripts
 * that read every master symbol from this module.
 */
export {
  IN_HOUSE_PARTY_ID,
  IN_HOUSE_PARTY_NAME,
  MASTER_LISTS,
  type MasterKind,
  type MasterListMeta,
} from "./master-kinds";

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
/** One phone rule for the mobile field and every entry of the phone list. */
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
const optionalId = string().trim().min(1).max(36).nullable().default(null);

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
  mobile,
}).transform((value) => {
  const cleanPhones = value.phones.length
    ? value.phones
    : value.mobile
      ? [value.mobile]
      : [];
  return {
    ...value,
    phones: cleanPhones,
    mobile: cleanPhones[0] ?? "",
  };
});
const partySchema = object({
  kind: literal("party"),
  name,
  address: optionalText(1000),
  gstin,
  mobile,
  tags: array(
    string()
      .trim()
      .min(1)
      .max(24)
      .transform((s) => s.toLowerCase()),
  )
    .max(30)
    .default([])
    .transform((tags) => [...new Set(tags)]),
  locations: array(
    object({
      id: string().trim().min(1).max(36),
      name: string().trim().min(1, "Enter a location name.").max(120),
      address: string().trim().min(1, "Enter a delivery address.").max(1000),
      isDefault: boolean(),
    }),
  )
    .max(50)
    .default([])
    .refine(
      (rows) =>
        rows.length === 0 || rows.filter((row) => row.isDefault).length === 1,
      "Choose one default delivery location.",
    )
    .refine(
      (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
      "Each location must be separate.",
    ),
  jobWorker: object({
    capacityCones: positiveCount,
    alertDays: positiveCount,
  })
    .nullable()
    .default(null),
  /** Short name printed on reports and job-work papers. */
  shortCode: optionalText(12).transform((s) => s.toUpperCase()),
  city: optionalText(60),
  state: optionalText(60),
  /** "NAME JAYGA / NAME NAHI JAYGA": print this party's name on challans and stickers. */
  printNameOnDocument: boolean().default(true),
  defaultBrokerId: optionalId,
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
  grams: number()
    .positive("Enter a weight above zero.")
    .max(100_000_000)
    .nullable()
    .default(null),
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
        record.mobile,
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
        record.shortCode,
        record.city,
        record.state,
        record.printNameOnDocument ? "" : "name not printed",
        ...record.tags,
        ...record.locations.flatMap((row) => [row.name, row.address]),
      ];
    case "color":
      return [record.name];
    case "tare_item":
      return [record.name, record.grams === null ? "" : `${record.grams} g`];
    case "quality":
      return [record.name];
  }
}
