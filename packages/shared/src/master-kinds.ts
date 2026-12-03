/**
 * Zod-free master list metadata and kind union so UI skeletons and navigation
 * can read list labels without pulling Zod schemas into the eager bundle.
 */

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

export type MasterKind = (typeof MASTER_LISTS)[number]["kind"];
export type MasterListMeta = (typeof MASTER_LISTS)[number];
