import { shades, type Shade } from "@kataria-syntex/shared/shades";
import { threadShade } from "@/content/home-shades";

/**
 * Real shades from the RAJ shade card (packages/shared shades.ts) used as
 * yarn art on the about, contact and visiting-card pages. They are product
 * colours, not brand colours, so they stay true whatever the brand preset is.
 */

const byCode = new Map(
  shades.map((shade) => [shade.code.toUpperCase(), shade]),
);

/** The shade with this code, ignoring case and outer spaces. */
export function findShade(code: string): Shade | undefined {
  return byCode.get(code.trim().toUpperCase());
}

/** Hue (0 to 360) and saturation (0 to 1) of a screen hex value. */
function hueOf(hex: string): { hue: number; saturation: number } {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return { hue: 0, saturation: 0 };
  const l = (max + min) / 2;
  const saturation = d / (1 - Math.abs(2 * l - 1));
  let hue: number;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  return { hue: (hue * 60 + 360) % 360, saturation };
}

/** Clear single dyes in hue order, so evenly spaced picks run as a spectrum. */
const spectrum = shades
  .filter((shade) => !shade.colors && hueOf(shade.hex).saturation > 0.35)
  .sort((a, b) => hueOf(a.hex).hue - hueOf(b.hex).hue);

function spread(count: number): Shade[] {
  if (count <= 0 || spectrum.length === 0) return [];
  if (count === 1) return [spectrum[0]];
  return Array.from(
    { length: count },
    (_, index) =>
      spectrum[Math.round((index * (spectrum.length - 1)) / (count - 1))],
  );
}

/**
 * One hank per year on the about page rail. The current year is the site
 * thread's own shade, so the thread runs on from it.
 */
export function yearShades(count: number): Shade[] {
  const picks = spread(Math.max(0, count - 1));
  return threadShade ? [...picks, threadShade] : spread(count);
}

/** The shade shown at each about-page dyeing step: code, lab dip and bulk lot. */
export const dyeShade = findShade("60") ?? spectrum[0];

/** The band of shades along the foot of the visiting card. */
export const tagShades = spread(16);
