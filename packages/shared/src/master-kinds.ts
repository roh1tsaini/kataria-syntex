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
  },
  {
    kind: "party",
    label: "Parties",
    singular: "party",
    emptyTitle: "No parties yet",
  },
  {
    kind: "color",
    label: "Color book",
    singular: "color",
    emptyTitle: "No colors yet",
  },
  {
    kind: "quality",
    label: "Denier / quality",
    singular: "denier / quality",
    emptyTitle: "No denier or quality names yet",
  },
  {
    kind: "tare_item",
    label: "Tare items",
    singular: "tare item",
    emptyTitle: "No tare items yet",
  },
] as const;

export type MasterKind = (typeof MASTER_LISTS)[number]["kind"];
