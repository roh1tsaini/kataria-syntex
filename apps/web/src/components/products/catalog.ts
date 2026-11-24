import { products, type YarnProduct } from "@kataria-syntex/shared";

export type Category = YarnProduct["category"];

/** Fibre groups in catalogue order, each with its yarns. */
export const fibreGroups = (
  ["Cotton", "Polyester", "Dyed"] as const satisfies readonly Category[]
)
  .map((category) => ({
    category,
    /** Value of the `?type=` filter and the group's element id. */
    key: category.toLowerCase(),
    items: products.filter((product) => product.category === category),
  }))
  .filter((group) => group.items.length > 0);

export type FibreGroup = (typeof fibreGroups)[number];

/** The `?type=` value as a group, or null for the whole range. */
export function activeGroup(type: string | null): FibreGroup | null {
  return fibreGroups.find((group) => group.key === type) ?? null;
}

/** Two-digit catalogue numbers: 01, 02, 03. */
export const indexNumber = (index: number) =>
  String(index + 1).padStart(2, "0");
