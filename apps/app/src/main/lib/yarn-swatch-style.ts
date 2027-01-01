import type { CSSProperties } from "react";

/**
 * The strands of a wound-yarn swatch, drawn like the public shade card
 * (`apps/web/src/components/shade/woven.ts`) from one saved `#rrggbb` color.
 */

const ROW_JITTER = [0.05, -0.03, 0.015, -0.055, 0.03, -0.02, 0.04, -0.015];

/** Shading across one strand: crown highlight to pressed groove. */
const PROFILE = [
  [0, 0.3],
  [0.1, 0.22],
  [0.36, 0],
  [0.62, -0.1],
  [0.85, -0.26],
  [1, -0.38],
] as const;

const cache = new Map<string, CSSProperties>();

/** amount > 0 lightens toward white, amount < 0 darkens toward black. */
function shift(hex: string, amount: number): string {
  const int = Number.parseInt(hex.slice(1), 16);
  const target = amount >= 0 ? 255 : 0;
  const channels = [(int >> 16) & 255, (int >> 8) & 255, int & 255].map(
    (value) => Math.round(value + (target - value) * Math.abs(amount)),
  );
  return `rgb(${channels.join(" ")})`;
}

export function yarnSwatchStyle(hex: string, rowHeight = 5): CSSProperties {
  const key = `${hex}|${rowHeight}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const stops = ROW_JITTER.flatMap((jitter, row) =>
    PROFILE.map(
      ([at, amount]) =>
        `${shift(hex, amount + jitter)} ${Number(((row + at) * rowHeight).toFixed(2))}px`,
    ),
  );
  const style = {
    backgroundColor: hex,
    "--yarn-strands": `repeating-linear-gradient(180deg, ${stops.join(", ")})`,
  } as CSSProperties;
  if (cache.size >= 256) cache.clear();
  cache.set(key, style);
  return style;
}
