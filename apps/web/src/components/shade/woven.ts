import type { CSSProperties } from "react";
import { threadRows } from "@/components/shade/thread";

/**
 * Wound-yarn swatch texture — the physical shade card, translated to CSS.
 *
 * A shade renders as strands of dyed yarn wound edge to edge: every row is
 * shaded like a cylinder lit from above (highlight on the crown, body in the
 * middle, and a press-shadow where the strand is squeezed against the next
 * one), then finished with a fine ply twist and a fiber-grain overlay so the
 * field reads as thread, not paint. Multi-color (melange) yarn is one
 * continuous thread carrying its palette in order along its length, so each
 * row is split into color segments along the row (thread.ts) — the same
 * thread the cone winds, seeded stable per shade.
 */

function parseHex(hex: string): [number, number, number] {
  const raw = hex.replace("#", "").trim();
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  const int = Number.parseInt(full, 16);
  if (!Number.isFinite(int)) return [128, 128, 128];
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

function toRgb(r: number, g: number, b: number): string {
  const clamped = (v: number) => Math.round(Math.min(255, Math.max(0, v)));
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

/**
 * Per-strand luminance jitter, cycling every 8 rows. Real wound yarn never
 * repeats with machine regularity — each strand catches the light slightly
 * differently. Deterministic, so server and client render identically.
 */
const ROW_JITTER = [0.05, -0.03, 0.015, -0.055, 0.03, -0.02, 0.04, -0.015];

/** Cylinder profile within one strand: crown highlight → pressed groove. */
const PROFILE: Array<[number, number]> = [
  [0, 0.3],
  [0.1, 0.22],
  [0.36, 0],
  [0.62, -0.1],
  [0.85, -0.26],
  [1, -0.38],
];

/* Melange thread tile — bigger than any swatch instance, so it paints
   edge to edge without repeating mid-swatch. */
const TILE_W = 240;
const TILE_ROWS = 28;

const cache = new Map<string, CSSProperties>();

const format = (value: number) => String(Number(value.toFixed(2)));

export function yarnBackground(
  colors: string[],
  rowHeight: number,
  seed: string | number,
): CSSProperties {
  const key = JSON.stringify([colors, rowHeight, seed]);
  const cached = cache.get(key);
  if (cached) return cached;
  const list = colors.length ? colors : ["#ffffff"];

  // Single-color shades: one strand of baked cylinder shading per row,
  // cycling through 8 jittered rows so the repeat is organic.
  if (list.length === 1) {
    const rows = ROW_JITTER.map((jitter) => ({ color: list[0], jitter }));

    const stops: string[] = [];
    rows.forEach(({ color, jitter }, row) => {
      const at = (fraction: number) =>
        row * rowHeight + fraction * rowHeight === 0
          ? "0"
          : `${format(row * rowHeight + fraction * rowHeight)}px`;
      PROFILE.forEach(([fraction, amount]) => {
        stops.push(`${shift(color, amount + jitter)} ${at(fraction)}`);
      });
    });
    const strands = `repeating-linear-gradient(180deg, ${stops.join(", ")})`;

    const result = {
      backgroundColor: list[0],
      "--yarn-strands": strands,
    } as CSSProperties;
    cache.set(key, result);
    return result;
  }

  // Melange: one continuous thread walked across every row (thread.ts) —
  // palette-ordered segments along the row, seeded stable per shade. Flat
  // hues go in the tile; the cylinder shading rides on top as white/black
  // light so it works over varying colors.
  const rows = threadRows({
    paletteLength: list.length,
    rowWidths: Array.from({ length: TILE_ROWS }, () => TILE_W),
    baseLen: 6 * rowHeight,
    seed,
  });
  const tileH = TILE_ROWS * rowHeight;
  const paths = list.map(() => "");
  rows.forEach((segments, row) => {
    const y = format(row * rowHeight);
    const h = format(rowHeight + 0.5);
    segments.forEach((segment) => {
      const w = format(segment.x1 - segment.x0 + 0.5);
      paths[segment.colorIndex] +=
        `M${format(segment.x0)} ${y}h${w}v${h}h-${w}Z`;
    });
  });
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${TILE_W}' height='${format(tileH)}'>` +
    paths
      .map((path, index) => `<path fill='${list[index]}' d='${path}'/>`)
      .join("") +
    "</svg>";
  const tile = `url("data:image/svg+xml,${svg
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/#/g, "%23")}")`;

  const result = {
    backgroundColor: list[0],
    "--yarn-tile": tile,
    "--yarn-row-height": `${rowHeight}px`,
  } as CSSProperties;
  cache.set(key, result);
  return result;
}
