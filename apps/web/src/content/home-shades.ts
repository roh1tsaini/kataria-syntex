import { shades, type Shade } from "@kataria-syntex/shared/shades";

/**
 * Which real shades from the RAJ shade card (packages/shared shades.ts) the
 * home page shows. These are product colours, not brand colours: they stay
 * true yarn shades whatever the brand preset is.
 */

const byCode = new Map(shades.map((shade) => [shade.code, shade]));

function pick(codes: readonly string[]): Shade[] {
  return codes.flatMap((code) => {
    const shade = byCode.get(code);
    return shade ? [shade] : [];
  });
}

/** Swatch colours for a shade: the melange palette, or its single dye. */
export function shadeColors(shade: Shade): string[] {
  return shade.colors ?? [shade.hex];
}

/**
 * The thread that runs down the home page: a three-colour space-dyed yarn,
 * so its light, mid and deep tones give the strand a real ply.
 */
export const threadShade = pick(["102DL"])[0];

/** Hanks on the hero rail, left to right. The thread drops from 102DL. */
export const heroHanks = pick([
  "88",
  "57",
  "63",
  "65",
  "102DL",
  "71D",
  "88N",
  "95",
]);

/** One hue at three depths, to show matching a shade code. */
export const labDipShades = pick(["60LL", "60", "64"]);

/**
 * The shade wall: every other shade on the card plus every melange, in card
 * order (78 shades, 13 columns by 6 rows on wide screens).
 */
export const wallShades = shades.filter(
  (shade, index) => index % 2 === 0 || shade.colors,
);

/** The shade shown first in the wall readout. */
export const wallDefault =
  wallShades.find((shade) => shade.code === "64R") ?? wallShades[0];
