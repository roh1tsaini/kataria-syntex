/**
 * Plain color name for a shade, derived from its screen hex value. The
 * physical shade card prints codes only, so this name is a search and
 * reading aid, not a dye specification.
 */

function toHsl(hex: string): { h: number; s: number; l: number } {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

/** Families that already describe a lightness and take no prefix. */
const fixedFamilies = new Set([
  "White",
  "Black",
  "Grey",
  "Beige",
  "Brown",
  "Wine",
]);

function family(h: number, s: number, l: number): string {
  if (s < 0.12) return l > 0.85 ? "White" : l < 0.2 ? "Black" : "Grey";
  if (s < 0.3 && h >= 180 && h < 260) return "Blue grey";
  if (h >= 10 && h < 50 && (s < 0.35 || l < 0.36))
    return l > 0.62 ? "Beige" : "Brown";
  if (h < 12 || h >= 345) return l > 0.8 ? "Pink" : "Red";
  if (h < 45) return "Orange";
  if (h < 70) return "Yellow";
  if (h < 165) return "Green";
  if (h < 185) return "Teal";
  if (h < 197) return "Cyan";
  if (h < 250) return "Blue";
  if (h < 300) return "Purple";
  return l < 0.33 ? "Wine" : "Pink";
}

export function shadeColorName(hex: string): string {
  const { h, s, l } = toHsl(hex);
  const name = family(h, s, l);
  if (fixedFamilies.has(name)) return name;
  const lower = name.toLowerCase();
  if (l >= 0.75) return `Light ${lower}`;
  if (l < 0.3) return `Deep ${lower}`;
  return name;
}
