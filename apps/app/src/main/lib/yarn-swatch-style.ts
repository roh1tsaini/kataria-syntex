import type { CSSProperties } from "react";

/**
 * Pure wound-yarn swatch styling shared by the YarnSwatch component and its
 * unit tests. The runtime color is recipe data; the cylinder shading comes
 * from a repeating linear gradient built per row.
 */

const ROW_JITTER = [0.05, -0.03, 0.015, -0.055, 0.03, -0.02, 0.04, -0.015];

/** Cylinder profile within one strand: crown highlight to pressed groove. */
const PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0, 0.3],
  [0.1, 0.22],
  [0.36, 0],
  [0.62, -0.1],
  [0.85, -0.26],
  [1, -0.38],
];

const FALLBACK_HEX = "#808080";
export const DEFAULT_YARN_ROW_HEIGHT = 18;

const cache = new Map<string, CSSProperties>();

function normalizeHex(hex: string): string {
  const raw = hex.trim().replace(/^#/, "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((char) => char + char)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return FALLBACK_HEX;
  return `#${full.toLowerCase()}`;
}

function parseHex(hex: string): [number, number, number] {
  const int = Number.parseInt(normalizeHex(hex).slice(1), 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

function toRgb(r: number, g: number, b: number): string {
  const clamped = (value: number) =>
    Math.round(Math.min(255, Math.max(0, value)));
  return `rgb(${clamped(r)} ${clamped(g)} ${clamped(b)})`;
}

/** amount > 0 lightens toward white, amount < 0 darkens toward black. */
function shift(hex: string, amount: number): string {
  const [r, g, b] = parseHex(hex);
  const target = amount >= 0 ? 255 : 0;
  const t = Math.abs(amount);
  return toRgb(
    r + (target - r) * t,
    g + (target - g) * t,
    b + (target - b) * t,
  );
}

const format = (value: number) => String(Number(value.toFixed(2)));

/** Stable seed hash, so every recipe keeps the same strand jitter order. */
export function yarnSwatchSeedOffset(seed: string | number): number {
  const text = String(seed);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % ROW_JITTER.length;
}

export function yarnSwatchStyle(
  hex: string,
  rowHeight: number,
  seed: string | number,
): CSSProperties {
  const color = normalizeHex(hex);
  const height =
    Number.isFinite(rowHeight) && rowHeight > 0
      ? rowHeight
      : DEFAULT_YARN_ROW_HEIGHT;
  const key = `${color}|${height}|${seed}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const offset = yarnSwatchSeedOffset(seed);
  const stops: string[] = [];
  for (let row = 0; row < ROW_JITTER.length; row += 1) {
    const jitter =
      ROW_JITTER[(row + offset) % ROW_JITTER.length] ?? ROW_JITTER[0] ?? 0;
    const at = (fraction: number) => {
      const px = row * height + fraction * height;
      return px === 0 ? "0" : `${format(px)}px`;
    };
    for (const [fraction, amount] of PROFILE) {
      stops.push(`${shift(color, amount + jitter)} ${at(fraction)}`);
    }
  }
  const strands = `repeating-linear-gradient(180deg, ${stops.join(", ")})`;
  const result = {
    backgroundColor: color,
    height: `${height}px`,
    "--yarn-strands": strands,
  } as CSSProperties;
  if (cache.size >= 256) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, result);
  return result;
}
