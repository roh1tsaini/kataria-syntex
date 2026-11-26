import { z } from "zod";
import type { HistoryKind } from "./business";
import {
  colorSpellings,
  QUALITY_FAMILIES,
  QUALITY_FAMILY_LABELS,
  qualitySpellings,
  SHADE_DEPTHS,
  SHADE_SYSTEM_LABELS,
  SHADE_SYSTEMS,
  TARE_TYPE_LABELS,
  TARE_TYPES,
  TUBE_MATERIAL_LABELS,
  TUBE_MATERIALS,
} from "./master-normalize";

export const MASTER_LISTS = [
  {
    kind: "company",
    label: "Companies",
    singular: "company",
    emptyTitle: "No companies yet",
    description: "Your company details and challan terms.",
  },
  {
    kind: "party",
    label: "Parties",
    singular: "party",
    emptyTitle: "No parties yet",
    description:
      "Suppliers, customers and job workers, shared across companies.",
  },
  {
    kind: "color",
    label: "Color book",
    singular: "color",
    emptyTitle: "No colors yet",
    description:
      "Party shades, notes and dye recipes, shared across companies.",
  },
  {
    kind: "quality",
    label: "Denier / quality",
    singular: "denier / quality",
    emptyTitle: "No denier or quality names yet",
    description: "The shared names picked in material entries.",
  },
  {
    kind: "tare_item",
    label: "Tare items",
    singular: "tare item",
    emptyTitle: "No tare items yet",
    description: "Tube, box and bag weights, shared across companies.",
  },
] as const;

export const masterKindSchema = z.enum([
  "company",
  "party",
  "color",
  "quality",
  "tare_item",
]);
export const IN_HOUSE_PARTY_ID = "00000000-0000-4000-8000-000000000001";
/** Fixed name of the built-in in-house job worker. */
export const IN_HOUSE_PARTY_NAME = "In-house";
export type MasterKind = z.infer<typeof masterKindSchema>;
const name = z.string().trim().min(1, "Enter a name.").max(120);
const optionalText = (max: number) => z.string().trim().max(max).default("");
const gstin = optionalText(15)
  .transform((s) => s.toUpperCase())
  .refine(
    (s) => !s || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s),
    "Enter a 15-character GSTIN.",
  );
const mobile = optionalText(24).refine(
  (s) => !s || /^\+?[\d ()-]{7,24}$/.test(s),
  "Enter a valid mobile number.",
);
const positiveCount = z
  .number()
  .int()
  .positive()
  .max(1_000_000)
  .nullable()
  .default(null);
const optionalId = z.string().trim().min(1).max(36).nullable().default(null);
/** Other spellings staff search by: Hindi names, misspellings, old codes. */
const aliases = z
  .array(z.string().trim().min(1).max(60))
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

export const masterRecipeSchema = z.object({
  id: z.string().trim().min(1).max(36),
  version: z.number().int().positive().default(1),
  /** The quality name from the Denier / quality list; older recipes may hold free text. */
  yarnName: z.string().trim().min(1, "Choose the recipe's quality.").max(120),
  yarnType: optionalText(60),
  /** Lab-dip or card reference written on the dye-house card, such as 115/10. */
  labDipRef: optionalText(40),
  timeMinutes: z.number().nonnegative().max(100_000).nullable().default(null),
  temperatureC: z.number().min(0).max(300).nullable().default(null),
  liquorRatio: z.string().trim().max(40).optional(),
  bathPh: z.string().trim().max(24).optional(),
  targetBatchKg: z.number().positive().max(100_000_000).nullable().optional(),
  steps: optionalText(4000),
  items: z
    .array(
      z.object({
        name: z
          .string()
          .trim()
          .min(1, "Enter a dye or chemical name.")
          .max(120),
        role: z.enum(["dye", "auxiliary", "salt_alkali", "other"]).optional(),
        gramsPerKg: z
          .number()
          .positive("Enter a quantity above zero.")
          .max(1_000_000),
      }),
    )
    .min(1, "Add at least one dye or chemical.")
    .max(100),
});
export type MasterRecipe = z.infer<typeof masterRecipeSchema>;

const companySchema = z.object({
  kind: z.literal("company"),
  name,
  address: optionalText(1000),
  gstin,
  pan: optionalText(10)
    .transform((s) => s.toUpperCase())
    .refine(
      (s) => !s || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s),
      "Enter a 10-character PAN.",
    ),
  mobile,
  terms: optionalText(4000),
});
const partySchema = z.object({
  kind: z.literal("party"),
  name,
  address: optionalText(1000),
  gstin,
  mobile,
  tags: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(24)
        .transform((s) => s.toLowerCase()),
    )
    .max(30)
    .default([])
    .transform((tags) => [...new Set(tags)]),
  locations: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(36),
        name: z.string().trim().min(1, "Enter a location name.").max(120),
        address: z
          .string()
          .trim()
          .min(1, "Enter a delivery address.")
          .max(1000),
        isDefault: z.boolean(),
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
  jobWorker: z
    .object({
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
  printNameOnDocument: z.boolean().default(true),
  defaultBrokerId: optionalId,
  /** Transporter details; kept only while the party has the transporter tag. */
  bookingStation: optionalText(120),
  godownAddress: optionalText(1000),
  distanceKm: z
    .number()
    .int("Enter whole kilometres.")
    .positive("Enter a distance above zero.")
    .max(10_000)
    .nullable()
    .default(null),
});
export const colorMasterInputSchema = z.object({
  kind: z.literal("color"),
  name,
  code: optionalText(40),
  partyId: z.string().trim().min(1).max(36).nullable().default(null),
  notes: optionalText(4000),
  isDark: z.boolean().default(false),
  shadeSystem: z.enum(SHADE_SYSTEMS).default("customer_name"),
  /** RAJ card depth; blank for shades outside a depth ladder. */
  depth: z.enum(SHADE_DEPTHS).nullable().default(null),
  defaultQualityId: optionalId,
  aliases,
  recipes: z
    .array(masterRecipeSchema)
    .max(50)
    .default([])
    .refine(
      (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
      "Each recipe must be separate.",
    ),
});
const qualitySchema = z.object({
  kind: z.literal("quality"),
  /** The fused name staff write and pick ("300 LICHI", "2/40 SPUN"). */
  name: name.max(60),
  family: z.enum(QUALITY_FAMILIES).nullable().default(null),
  denierOrCount: z
    .number()
    .positive("Enter a denier or count above zero.")
    .max(100_000)
    .nullable()
    .default(null),
  ply: z
    .number()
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
const tareSchema = z.object({
  kind: z.literal("tare_item"),
  name,
  type: z.enum(TARE_TYPES).default("tube"),
  /** Tubes only: paper tubes fail in the dye bath, PVC ones survive it. */
  material: z.enum(TUBE_MATERIALS).nullable().default(null),
  grams: z
    .number()
    .positive("Enter a weight above zero.")
    .max(100_000_000)
    .nullable()
    .default(null),
  active: z.boolean().default(true),
});

export const masterInputSchema = z.discriminatedUnion("kind", [
  companySchema,
  partySchema,
  colorMasterInputSchema,
  qualitySchema,
  tareSchema,
]);
export type MasterInput = z.infer<typeof masterInputSchema>;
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
