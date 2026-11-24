/**
 * Light, mid and deep tones of a yarn palette, ordered by brightness. A
 * melange gives three real tones; a single dye uses its one colour for all.
 */
export type ThreadTones = { light: string; mid: string; deep: string };

function luminance(hex: string): number {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  if (!Number.isFinite(value)) return 0;
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function threadTones(colors: readonly string[]): ThreadTones {
  const sorted = [...colors].sort((a, b) => luminance(b) - luminance(a));
  const light = sorted[0] ?? "";
  const deep = sorted[sorted.length - 1] ?? light;
  const mid = sorted[Math.floor((sorted.length - 1) / 2)] ?? light;
  return { light, mid, deep };
}
