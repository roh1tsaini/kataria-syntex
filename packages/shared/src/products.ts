/**
 * Yarn catalog: the qualities Kataria Syntex actually trades, as the shop
 * writes them. Filament deniers carry no ply and no "D"; spun counts use
 * slash ply/count. Specs list only what the shop's own records show, so
 * unconfirmed supply terms stay off the site.
 */
export const YARN_FAMILIES = ["dty", "spun", "jari"] as const;

export type YarnFamily = (typeof YARN_FAMILIES)[number];

/** The shop's word for each yarn family, used as a heading. */
export const yarnFamilyLabels: Record<YarnFamily, string> = {
  dty: "DTY",
  spun: "Spun polyester",
  jari: "Jari",
};

export interface YarnProduct {
  slug: string;
  /** Denier or count as the shop writes it; shown in mono. */
  reference: string;
  /** The quality, spelled the way staff spell it. */
  name: string;
  family: YarnFamily;
  headline: string;
  description: string;
  image: string;
  imageAlt: string;
  specs: { label: string; value: string }[];
}

export const products: YarnProduct[] = [
  {
    slug: "300-lichi",
    reference: "300",
    name: "300 LICHI",
    family: "dty",
    headline:
      "300 denier draw-textured polyester filament, dyed to a shade card code.",
    description:
      "A 300 denier draw-textured polyester filament yarn, one of the two 300 denier qualities we trade. It comes on cones and is dyed through job work to a code from our shade card.",
    image: "/images/dyed-cones.webp",
    imageAlt: "Yarn cones in dyed colours standing on a creel rack",
    specs: [
      { label: "Denier", value: "300" },
      { label: "Yarn", value: "Draw-textured polyester filament" },
      { label: "Form", value: "Cone" },
    ],
  },
  {
    slug: "300-catonic",
    reference: "300",
    name: "300 CATONIC",
    family: "dty",
    headline: "The cationic-dyeable 300 denier quality.",
    description:
      "The cationic-dyeable side of our 300 denier draw-textured polyester filament. It takes a different dye class from 300 LICHI and comes on cones.",
    image: "/images/yarn-cone.webp",
    imageAlt: "A single cone of bright green yarn",
    specs: [
      { label: "Denier", value: "300" },
      { label: "Yarn", value: "Draw-textured polyester filament" },
      { label: "Form", value: "Cone" },
      { label: "Dye class", value: "Cationic" },
    ],
  },
  {
    slug: "255-neps",
    reference: "255",
    name: "255 NEPS",
    family: "dty",
    headline: "A 255 denier filament with a neps character in the yarn.",
    description:
      "A 255 denier draw-textured polyester filament with a neps character in the yarn. It comes on cones and is dyed through job work to a code from our shade card.",
    image: "/images/yarn-cones.webp",
    imageAlt: "Cream coloured yarn wound on cones, stacked on shelves",
    specs: [
      { label: "Denier", value: "255" },
      { label: "Yarn", value: "Draw-textured polyester filament" },
      { label: "Form", value: "Cone" },
    ],
  },
  {
    slug: "2-40-spun",
    reference: "2/40",
    name: "2/40 SPUN",
    family: "spun",
    headline: "Two ply of 40s spun polyester, the workhorse count.",
    description:
      "Two ply of 40s spun polyester, written the way our weighment sheets write it. It comes on cones and cheeses and is dyed through job work to a code from our shade card.",
    image: "/images/yarn-cones.webp",
    imageAlt: "Cream coloured yarn wound on cones, stacked on shelves",
    specs: [
      { label: "Count", value: "2/40" },
      { label: "Yarn", value: "Spun polyester" },
      { label: "Ply", value: "Two ply of 40s" },
      { label: "Form", value: "Cone or cheese" },
    ],
  },
  {
    slug: "40-1-spun",
    reference: "40/1",
    name: "40/1 SPUN",
    family: "spun",
    headline: "Single 40s spun polyester, the one-fold form of the 2/40 base.",
    description:
      "Single 40s spun polyester, the one-fold form of the 40s base we also run two-ply as 2/40. It comes on cones and cheeses and is dyed through job work to a code from our shade card.",
    image: "/images/yarn-cone.webp",
    imageAlt: "A single cone of bright green yarn",
    specs: [
      { label: "Count", value: "40/1" },
      { label: "Yarn", value: "Spun polyester" },
      { label: "Ply", value: "Single 40s" },
      { label: "Form", value: "Cone or cheese" },
    ],
  },
  {
    slug: "3-20-spun",
    reference: "3/20",
    name: "3/20 SPUN",
    family: "spun",
    headline:
      "Three ply of 20s spun polyester, the heaviest spun count we trade.",
    description:
      "Three ply of 20s spun polyester, the heaviest of the spun counts we trade. It comes on cones and cheeses and is dyed through job work to a code from our shade card.",
    image: "/images/yarn-cones.webp",
    imageAlt: "Cream coloured yarn wound on cones, stacked on shelves",
    specs: [
      { label: "Count", value: "3/20" },
      { label: "Yarn", value: "Spun polyester" },
      { label: "Ply", value: "Three ply of 20s" },
      { label: "Form", value: "Cone or cheese" },
    ],
  },
  {
    slug: "jari",
    reference: "75/100/150",
    name: "JARI",
    family: "jari",
    headline: "Metallic jari in 75, 100 and 150 denier, gold and silver.",
    description:
      "Jari in 75, 100 and 150 denier, in gold and silver. It is the metallic line we trade beside the polyester yarn.",
    image: "/images/yarn-cone.webp",
    imageAlt: "A single cone of bright green yarn",
    specs: [
      { label: "Denier", value: "75, 100 and 150" },
      { label: "Yarn", value: "Metallic jari" },
      { label: "Finish", value: "Gold and silver" },
    ],
  },
];

export function getProduct(slug: string) {
  return products.find((product) => product.slug === slug);
}
