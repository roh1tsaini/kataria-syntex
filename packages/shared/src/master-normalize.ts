/**
 * Zod-free master helpers shared by the server, the demo API and the client:
 * the fused names staff already write ("300 LICHI", "2/40 SPUN",
 * "COFFEE-1006", "1152 COFFEE"), the search spellings that must find them,
 * and the packing tare formula.
 */

export const QUALITY_FAMILIES = [
  "filament_dty",
  "spun",
  "jari",
  "other",
] as const;
export type QualityFamily = (typeof QUALITY_FAMILIES)[number];
export const QUALITY_FAMILY_LABELS: Record<QualityFamily, string> = {
  filament_dty: "Filament (DTY)",
  spun: "Spun",
  jari: "Jari",
  other: "Other",
};

export const SHADE_SYSTEMS = [
  "raj_card",
  "block_code",
  "customer_name",
  "lab_dip",
] as const;
export type ShadeSystem = (typeof SHADE_SYSTEMS)[number];
export const SHADE_SYSTEM_LABELS: Record<ShadeSystem, string> = {
  raj_card: "RAJ shade card",
  block_code: "Name and block code",
  customer_name: "Customer or dyer shade",
  lab_dip: "Lab dip",
};

export const SHADE_DEPTHS = ["LL", "L", "medium", "D", "DD"] as const;
export type ShadeDepth = (typeof SHADE_DEPTHS)[number];
export const SHADE_DEPTH_LABELS: Record<ShadeDepth, string> = {
  LL: "Lightest (LL)",
  L: "Light (L)",
  medium: "Base",
  D: "Dark (D)",
  DD: "Darkest (DD)",
};

export const TARE_TYPES = ["tube", "box", "bag"] as const;
export type TareType = (typeof TARE_TYPES)[number];
/** The shop says cone and tube, carton and box, cover and bag for the same things. */
export const TARE_TYPE_LABELS: Record<TareType, string> = {
  tube: "Tube / cone",
  box: "Box / carton",
  bag: "Bag / cover",
};
export const TUBE_MATERIALS = ["paper", "pvc"] as const;
export type TubeMaterial = (typeof TUBE_MATERIALS)[number];
export const TUBE_MATERIAL_LABELS: Record<TubeMaterial, string> = {
  paper: "Paper",
  pvc: "PVC",
};

/**
 * Name limits for a master record. The form field and the route schema read the
 * same number, so a longer name is refused before it is typed and again when it
 * is sent.
 */
export const MASTER_NAME_MAX_LENGTH = 120;

/** A quality name stays short because staff pick it from a list all day. */
export const QUALITY_NAME_MAX_LENGTH = 60;

/** Preset party roles; staff may add their own tags beside them. */
export const PARTY_ROLE_TAGS = [
  "supplier",
  "customer",
  "job worker",
  "broker",
  "transporter",
] as const;

const collapse = (text: string) => text.trim().replace(/\s+/g, " ");

function numberText(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "";
  // Jari is sold as ".80 FLORA"; keep the trade's leading-dot spelling.
  const text = String(value);
  return text.startsWith("0.") ? text.slice(1) : text;
}

/**
 * The name staff write for a quality, built from its parts: filament and jari
 * by denier first ("300 LICHI"), spun by ply and count ("2/40 SPUN"; a single
 * ply reads "40/1 SPUN").
 */
export function qualityFusedName(parts: {
  family: QualityFamily | null;
  denierOrCount: number | null;
  ply: number | null;
  qualityName: string;
}): string {
  const number = numberText(parts.denierOrCount);
  const word = collapse(parts.qualityName).toUpperCase();
  const lead =
    number && parts.family === "spun"
      ? parts.ply && parts.ply > 1
        ? `${parts.ply}/${number}`
        : `${number}/1`
      : number;
  return collapse(`${lead} ${word}`);
}

/**
 * One search word in the trade's canonical spelling: `2-40` and `2x40` read
 * `2/40`, `40s` reads `40/1`, `300d` reads `300`. Other words come back
 * lowercased and unchanged.
 */
export function canonicalQualityWord(word: string): string {
  const lower = word.trim().toLowerCase();
  const pair = /^(\d+)\s*[-x×*]\s*(\d+)$/.exec(lower);
  if (pair) return `${pair[1]}/${pair[2]}`;
  const singles = /^(\d+)s$/.exec(lower);
  if (singles) return `${singles[1]}/1`;
  const denier = /^(\d*\.?\d+)d$/.exec(lower);
  if (denier?.[1]) return denier[1];
  // A fused denier plus trade word ("300ds") reads as two words ("300 ds"),
  // the same key as the spaced spelling.
  const fused = /^(\d+(?:\.\d+)?)([a-z]{2,})$/.exec(lower);
  if (fused?.[1] && fused[2]) return `${fused[1]} ${fused[2]}`;
  return lower;
}

/** Alternate tokens for one lowercased quality word (`40/1` <-> `40s`, `300` <-> `300d`, `2/40` <-> `2-40`/`2x40`). */
function qualityWordVariants(word: string): string[] {
  const lower = word.trim().toLowerCase();
  if (!lower) return [];
  const canonical = canonicalQualityWord(lower);
  const out = new Set<string>([lower, canonical]);
  const pair = /^(\d+)\/(\d+)$/.exec(canonical);
  if (pair) {
    out.add(`${pair[1]}-${pair[2]}`);
    out.add(`${pair[1]}x${pair[2]}`);
    if (pair[2] === "1") out.add(`${pair[1]}s`);
  } else if (/^\d*\.?\d+$/.test(canonical)) {
    out.add(`${canonical}d`);
  }
  return [...out];
}

/** The query words a quality search tries: what was typed plus alternate denier/count spellings. */
export function qualityQueryWords(word: string): string[] {
  return qualityWordVariants(word);
}

/**
 * Extra spellings a picker matches for one quality name: `2/40` also as
 * `2-40` and `2x40`, `40/1` also as `40s`, `300` also as `300D`, full-phrase
 * swaps ("2-40 spun", "300d lichi"), and reversed words ("LICHI 300").
 */
export function qualitySpellings(name: string): string[] {
  const words = collapse(name).toLowerCase().split(" ").filter(Boolean);
  const out = new Set<string>();
  for (const [index, word] of words.entries()) {
    for (const variant of qualityWordVariants(word)) {
      if (variant === word) continue;
      out.add(variant);
      if (words.length > 1) {
        const swapped = [...words];
        swapped[index] = variant;
        out.add(swapped.join(" "));
        out.add([...swapped].reverse().join(" "));
      }
    }
  }
  if (words.length > 1) out.add([...words].reverse().join(" "));
  return [...out];
}

/**
 * Duplicate key for a quality name: trimmed, case-folded, spaces collapsed
 * and each word in its canonical spelling, so `2-40 spun` and `2/40 SPUN`
 * are one quality.
 */
export function qualityNameKey(name: string): string {
  return collapse(name)
    .split(" ")
    .filter(Boolean)
    .map(canonicalQualityWord)
    .join(" ");
}

/** RAJ card grammar: a base number with optional depth and tone letters ("60LL", "88LD"). */
export function rajShadeParts(
  code: string,
): { base: string; suffix: string; depth: ShadeDepth } | null {
  const match = /^(\d{2,3})([A-Z]{0,3})$/.exec(code.trim().toUpperCase());
  if (!match?.[1]) return null;
  const suffix = match[2] ?? "";
  // Tone letters (R, G, N, ...) sit beside the depth; the last L or D wins.
  const last = suffix.match(/[LD]/g)?.at(-1);
  const depth: ShadeDepth = suffix.includes("LL")
    ? "LL"
    : suffix.includes("DD")
      ? "DD"
      : last === "L" || last === "D"
        ? last
        : "medium";
  return { base: match[1], suffix, depth };
}

/**
 * The shade system a typed code most likely belongs to: RAJ card codes
 * ("60L"), four-digit block codes ("1006"), otherwise a customer or dyer
 * shade. Staff can still pick another.
 */
export function suggestShadeSystem(code: string): ShadeSystem {
  const trimmed = code.trim();
  if (rajShadeParts(trimmed)) return "raj_card";
  if (/^\d{4}$/.test(trimmed)) return "block_code";
  return "customer_name";
}

/**
 * A shade as the trade writes it, code and name together: block codes follow
 * the name ("COFFEE-1006"), a dash-led code follows it too ("OFF WHITE
 * -8012"), and other codes lead ("1152 COFFEE", "60L SKY").
 */
export function colorDisplayName(color: {
  name: string;
  code: string;
  shadeSystem?: ShadeSystem | null;
}): string {
  const name = collapse(color.name);
  const code = collapse(color.code);
  if (!code || name.toUpperCase().includes(code.toUpperCase())) return name;
  if (!name) return code;
  if (code.startsWith("-")) return `${name} ${code}`;
  if (color.shadeSystem === "block_code") return `${name}-${code}`;
  return `${code} ${name}`;
}

/** Every way staff may type a shade: the shown pair, the other order and its aliases. */
export function colorSpellings(color: {
  name: string;
  code: string;
  aliases?: readonly string[];
}): string[] {
  const name = collapse(color.name);
  const rawCode = collapse(color.code);
  const code = rawCode.replace(/^-/, "");
  const out = new Set<string>(color.aliases ?? []);
  if (name && code) {
    out.add(`${name}-${code}`);
    out.add(`${name} ${code}`);
    out.add(`${code} ${name}`);
    if (rawCode.startsWith("-")) {
      out.add(`${name} ${rawCode}`);
      out.add(`${rawCode} ${name}`);
    }
  }
  return [...out];
}

/**
 * Packing tare: `tare = (cones × per-cone weight) + cover weight`, in grams.
 * Staff may still enter the tare by hand; this is only the default.
 */
export function tareLessGrams(
  cheese: number,
  perConeGrams: number,
  coverGrams: number,
): number {
  return cheese * perConeGrams + coverGrams;
}
