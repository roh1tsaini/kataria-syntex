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
    label: "Colors",
    singular: "color",
    emptyTitle: "No colors yet",
  },
  {
    kind: "quality",
    label: "Deniers",
    singular: "denier",
    emptyTitle: "No deniers yet",
  },
  {
    kind: "tare_item",
    label: "Tare items",
    singular: "tare item",
    emptyTitle: "No tare items yet",
  },
] as const;

export type MasterKind = (typeof MASTER_LISTS)[number]["kind"];

/** One list by its kind. */
export const masterList = (kind: MasterKind) =>
  MASTER_LISTS.find((list) => list.kind === kind) ?? MASTER_LISTS[0];
