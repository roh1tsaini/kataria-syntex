import type {
  DyeForm,
  DyeSuggestion,
} from "@kataria-syntex/shared/dye-catalog";
import { DYE_REFERENCE } from "./dye-reference.ts";

/**
 * Shop short forms and common misspellings, mapped to the supplier's word.
 * Single letters are only replaced as whole words, so codes such as `2GN`
 * stay intact.
 */
const WORD_ALIASES: Readonly<Record<string, string>> = {
  VOILET: "VIOLET",
  VOILATE: "VIOLET",
  GODEN: "GOLDEN",
  GOLD: "GOLDEN",
  GRAY: "GREY",
  KHAKI: "KHAKHI",
  TURQ: "TURQUOISE",
  T: "TURQUOISE",
  Y: "YELLOW",
  N: "NAVY",
};

/**
 * Words that do not tell two dyes apart in shop writing: the supplier's range
 * name, the brilliance prefix, strength and physical form.
 */
const IGNORED_WORDS = new Set([
  "CORALENE",
  "COLOCET",
  "LUNAR",
  "BRILL",
  "BRILLIANT",
  "CONC",
  "LIQUID",
  "GRAINS",
]);

/** Shop spellings that differ by more than a word, keyed by supplier code. */
const SHOP_NAMES: readonly (readonly [shopName: string, code: string])[] = [
  ["YELLOW 2RFL", "T033340147"],
];

/**
 * Comparable form of a dye name: upper case, no punctuation or spaces, shop
 * aliases expanded, range, strength and form words dropped and leading zeros
 * removed, so `VOILET 3R`, `Violet 3R` and `CORALENE VIOLET 3R CONC` agree.
 */
export function dyeMatchKey(name: string): string {
  return name
    .toUpperCase()
    .replace(/\bH\s*\/\s*C(?:ONC)?\b/g, " ")
    .replace(/\d+(?:\.\d+)?\s*%/g, " ")
    .replace(/\+/g, " PLUS ")
    .split(/[^A-Z0-9]+/)
    .filter((word) => word && !IGNORED_WORDS.has(word))
    .map((word) => WORD_ALIASES[word] ?? word.replace(/^0+(?=\d)/, ""))
    .join("");
}

/** The strength or concentration printed in a supplier name, if any. */
export function dyeStrength(name: string): string | undefined {
  const upper = name.toUpperCase();
  return (
    /\b\d+\s*%/.exec(upper)?.[0].replace(/\s+/g, "") ??
    (/\bH\s*\/\s*CONC\b/.test(upper)
      ? "H/CONC"
      : /\bH\s*\/\s*C\b/.test(upper)
        ? "H/C"
        : /\bCONC\b/.test(upper)
          ? "CONC"
          : undefined)
  );
}

/** Physical form read from a supplier name; disperse dyes are powder unless named. */
export function dyeForm(name: string): DyeForm {
  const upper = name.toUpperCase();
  if (/\bLIQUID\b/.test(upper)) return "liquid";
  if (/\bGRAINS\b/.test(upper)) return "grains";
  return "powder";
}

type ReferenceDye = {
  code: string;
  name: string;
  keys: readonly string[];
  exact: string;
};

/** Name with only punctuation and spacing removed, to pair catalog rows. */
function exactKey(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9%]+/g, "");
}

let referenceDyes: readonly ReferenceDye[] | null = null;

function references(): readonly ReferenceDye[] {
  referenceDyes ??= DYE_REFERENCE.map(([code, name]) => ({
    code,
    name,
    exact: exactKey(name),
    keys: [
      dyeMatchKey(name),
      ...SHOP_NAMES.filter(([, shopCode]) => shopCode === code).map(
        ([shopName]) => dyeMatchKey(shopName),
      ),
    ],
  }));
  return referenceDyes;
}

function supplierFacts(code: string, name: string) {
  const strength = dyeStrength(name);
  return {
    code,
    form: dyeForm(name),
    ...(strength ? { strength } : {}),
  };
}

/** 0 for an exact key, 1 for a key or code that starts with the query, 2 otherwise. */
function rank(
  keys: readonly string[],
  code: string | undefined,
  query: string,
) {
  if (!query) return 2;
  if (keys.some((key) => key === query)) return 0;
  if (keys.some((key) => key.startsWith(query)) || code?.startsWith(query))
    return 1;
  return 2;
}

/**
 * Joins the saved catalog rows with the supplier reference for one query.
 * A catalog row with the same supplier name gains the code, strength and
 * form; the rest of the reference fills in dyes the catalog does not list.
 */
export function mergeDyeSuggestions(
  catalog: readonly DyeSuggestion[],
  query: string,
  limit: number,
): DyeSuggestion[] {
  const key = dyeMatchKey(query);
  const lower = query.trim().toLowerCase();
  const byExact = new Map(references().map((dye) => [dye.exact, dye]));
  const used = new Set<string>();
  const ranked: { suggestion: DyeSuggestion; rank: number }[] = [];

  for (const row of catalog) {
    const reference = byExact.get(exactKey(row.name));
    if (reference) used.add(reference.code);
    ranked.push({
      suggestion: reference
        ? { ...row, ...supplierFacts(reference.code, reference.name) }
        : row,
      rank: rank([dyeMatchKey(row.name)], reference?.code, key),
    });
  }
  for (const dye of references()) {
    if (used.has(dye.code)) continue;
    const matches =
      !lower ||
      (key !== "" && dye.keys.some((candidate) => candidate.includes(key))) ||
      (key !== "" && dye.code.startsWith(key)) ||
      dye.name.toLowerCase().includes(lower);
    if (!matches) continue;
    ranked.push({
      suggestion: {
        name: dye.name,
        shade: "",
        ...supplierFacts(dye.code, dye.name),
      },
      rank: rank(dye.keys, dye.code, key),
    });
  }
  return ranked
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.suggestion.name.localeCompare(b.suggestion.name) ||
        a.suggestion.shade.localeCompare(b.suggestion.shade),
    )
    .slice(0, limit)
    .map(({ suggestion }) => suggestion);
}
