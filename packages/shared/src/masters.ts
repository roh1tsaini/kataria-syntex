import { z } from "zod";
import type { HistoryKind } from "./business";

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

export const recipeSchema = z.object({
  id: z.string().trim().min(1).max(36),
  version: z.number().int().positive().default(1),
  yarnName: z.string().trim().min(1, "Enter the recipe's yarn name.").max(120),
  yarnType: optionalText(60),
  timeMinutes: z.number().nonnegative().max(100_000).nullable().default(null),
  temperatureC: z.number().min(0).max(300).nullable().default(null),
  steps: optionalText(4000),
  items: z
    .array(
      z.object({
        name: z
          .string()
          .trim()
          .min(1, "Enter a dye or chemical name.")
          .max(120),
        gramsPerKg: z
          .number()
          .positive("Enter a quantity above zero.")
          .max(1_000_000),
      }),
    )
    .min(1, "Add at least one dye or chemical.")
    .max(100),
});
export type MasterRecipe = z.infer<typeof recipeSchema>;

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
      kgBasis: z
        .enum(["includes_tubes", "excludes_tubes", "unknown"])
        .default("unknown"),
    })
    .nullable()
    .default(null),
});
const colorSchema = z.object({
  kind: z.literal("color"),
  name,
  code: optionalText(40),
  partyId: z.string().trim().min(1).max(36).nullable().default(null),
  notes: optionalText(4000),
  isDark: z.boolean().default(false),
  recipes: z
    .array(recipeSchema)
    .max(50)
    .default([])
    .refine(
      (rows) => new Set(rows.map((row) => row.id)).size === rows.length,
      "Each recipe must be separate.",
    ),
});
const qualitySchema = z.object({
  kind: z.literal("quality"),
  name: name.max(60),
});
const tareSchema = z.object({
  kind: z.literal("tare_item"),
  name,
  type: z.enum(["tube", "box", "bag"]).default("tube"),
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
  colorSchema,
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
        ...record.tags,
        ...record.locations.flatMap((row) => [row.name, row.address]),
      ];
    case "color":
      return [
        record.name,
        record.code,
        record.notes,
        ...record.recipes.flatMap((recipe) => [
          recipe.yarnName,
          recipe.yarnType,
        ]),
      ];
    case "tare_item":
      return [record.name, record.type, record.active ? "active" : "inactive"];
    case "quality":
      return [record.name];
  }
}
