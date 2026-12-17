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
import {
  colorSpellings,
  MASTER_NAME_MAX_LENGTH,
  QUALITY_FAMILIES,
  QUALITY_FAMILY_LABELS,
  QUALITY_NAME_MAX_LENGTH,
  qualitySpellings,
  SHADE_DEPTHS,
  SHADE_SYSTEM_LABELS,
  SHADE_SYSTEMS,
  TARE_TYPE_LABELS,
  TARE_TYPES,
  TUBE_MATERIAL_LABELS,
  TUBE_MATERIALS,
} from "./master-normalize";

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
/** Other spellings staff search by: Hindi names, misspellings, old codes. */
const aliases = array(string().trim().min(1).max(60))
  .max(20, "Keep at most 20 other names.")
  .default([])
  .transform((rows) => {
    const seen = new Set<string>();
    return rows.filter((row) => {
      const key = row.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

export const masterRecipeSchema = object({
  id: string().trim().min(1).max(36),
  version: number().int().positive().default(1),
  /** The quality name from the Denier / quality list; older recipes may hold free text. */
  yarnName: string().trim().min(1, "Choose the recipe's quality.").max(120),
  yarnType: optionalText(60),
  /** Lab-dip or card reference written on the dye-house card, such as 115/10. */
  labDipRef: optionalText(40),
  timeMinutes: number().nonnegative().max(100_000).nullable().default(null),
  temperatureC: number().min(0).max(300).nullable().default(null),
  liquorRatio: string().trim().max(40).optional(),
  bathPh: string().trim().max(24).optional(),
  targetBatchKg: number().positive().max(100_000_000).nullable().optional(),
  steps: optionalText(4000),
  items: array(
    object({
      name: string().trim().min(1, "Enter a dye or chemical name.").max(120),
      role: zEnum(["dye", "auxiliary", "salt_alkali", "other"]).optional(),
      gramsPerKg: number()
        .positive("Enter a quantity above zero.")
        .max(1_000_000),
    }),
  )
    .min(1, "Add at least one dye or chemical.")
    .max(100),
});
export type MasterRecipe = ZodInfer<typeof masterRecipeSchema>;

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
  terms: optionalText(4000),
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
  /** Transporter details; kept only while the party has the transporter tag. */
  bookingStation: optionalText(120),
  godownAddress: optionalText(1000),
  distanceKm: number()
    .int("Enter whole kilometres.")
    .positive("Enter a distance above zero.")
    .max(10_000)
    .nullable()
    .default(null),
});
export const colorMasterInputSchema = object({
  kind: literal("color"),
  name,
  code: optionalText(40),
  partyId: string().trim().min(1).max(36).nullable().default(null),
  notes: optionalText(4000),
  isDark: boolean().default(false),
  shadeSystem: zEnum(SHADE_SYSTEMS).default("customer_name"),
  /** RAJ card depth; blank for shades outside a depth ladder. */
  depth: zEnum(SHADE_DEPTHS).nullable().default(null),
  defaultQualityId: optionalId,
  aliases,
  recipes: array(masterRecipeSchema)
    .max(50)
    .default([])
    .refine(
      (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
      "Each recipe must be separate.",
    ),
});
const qualitySchema = object({
  kind: literal("quality"),
  /** The fused name staff write and pick ("300 LICHI", "2/40 SPUN"). */
  name: name.max(QUALITY_NAME_MAX_LENGTH),
  family: zEnum(QUALITY_FAMILIES).nullable().default(null),
  denierOrCount: number()
    .positive("Enter a denier or count above zero.")
    .max(100_000)
    .nullable()
    .default(null),
  ply: number()
    .int("Enter a whole number of plies.")
    .positive()
    .max(12)
    .nullable()
    .default(null),
  qualityName: optionalText(40).transform((s) => s.toUpperCase()),
  hsnCode: optionalText(8).refine(
    (s) => !s || /^\d{4}(\d{2})?(\d{2})?$/.test(s),
    "Enter a 4, 6 or 8-digit HSN code.",
  ),
  /** Colour of the tube nose ring or dot that marks this quality in the shed. */
  tubeColor: optionalText(30),
  aliases,
});
const tareSchema = object({
  kind: literal("tare_item"),
  name,
  type: zEnum(TARE_TYPES).default("tube"),
  /** Tubes only: paper tubes fail in the dye bath, PVC ones survive it. */
  material: zEnum(TUBE_MATERIALS).nullable().default(null),
  grams: number()
    .positive("Enter a weight above zero.")
    .max(100_000_000)
    .nullable()
    .default(null),
  active: boolean().default(true),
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
        record.bookingStation,
        record.godownAddress,
        record.printNameOnDocument ? "" : "name not printed",
        ...record.tags,
        ...record.locations.flatMap((row) => [row.name, row.address]),
      ];
    case "color":
      return [
        record.name,
        record.code,
        record.notes,
        SHADE_SYSTEM_LABELS[record.shadeSystem],
        ...colorSpellings(record),
        ...record.recipes.flatMap((recipe) => [
          recipe.yarnName,
          recipe.yarnType,
          recipe.labDipRef,
        ]),
      ];
    case "tare_item":
      return [
        record.name,
        record.type,
        TARE_TYPE_LABELS[record.type],
        record.material ? TUBE_MATERIAL_LABELS[record.material] : "",
        record.active ? "active" : "inactive",
      ];
    case "quality":
      return [
        record.name,
        record.qualityName,
        record.hsnCode,
        record.tubeColor,
        record.family ? QUALITY_FAMILY_LABELS[record.family] : "",
        ...record.aliases,
        ...qualitySpellings(record.name),
        ...record.aliases.flatMap(qualitySpellings),
      ];
  }
}
