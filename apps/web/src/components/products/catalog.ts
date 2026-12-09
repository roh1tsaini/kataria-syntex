import {
  products,
  yarnFamilyLabels,
  YARN_FAMILIES,
  type YarnFamily,
} from "@kataria-syntex/shared/products";

export type { YarnFamily };

/** Yarn families in catalogue order, each with its qualities. */
export const familyGroups = YARN_FAMILIES.map((family) => ({
  family,
  /** Heading and filter label. */
  label: yarnFamilyLabels[family],
  /** Value of the `?type=` filter and the group's element id. */
  key: family,
  items: products.filter((product) => product.family === family),
})).filter((group) => group.items.length > 0);

export type FamilyGroup = (typeof familyGroups)[number];

/** The `?type=` value as a group, or null for the whole range. */
export function activeGroup(type: string | null): FamilyGroup | null {
  return familyGroups.find((group) => group.key === type) ?? null;
}

/** Two-digit catalogue numbers: 01, 02, 03. */
export const indexNumber = (index: number) =>
  String(index + 1).padStart(2, "0");
