import type { RecycleItem } from "@kataria-syntex/shared/business";
import { foldSearch } from "@kataria-syntex/shared/format";

export type RegisterSort<Key extends string> = {
  key: Key;
  direction: "asc" | "desc";
};

export type RegisterPeriod =
  | "all"
  | "today"
  | "week"
  | "month"
  | "this-month"
  | `custom:${string}:${string}`;

const CUSTOM_PERIOD_PREFIX = "custom:";

export function makeCustomRegisterPeriod(
  first: string,
  last: string,
): RegisterPeriod {
  return `${CUSTOM_PERIOD_PREFIX}${first}:${last}`;
}

export function registerPeriodParts(period: string) {
  if (!period.startsWith(CUSTOM_PERIOD_PREFIX)) return null;
  const value = period.slice(CUSTOM_PERIOD_PREFIX.length);
  const separator = value.indexOf(":");
  if (separator < 0) return { first: "", last: "" };
  return {
    first: value.slice(0, separator),
    last: value.slice(separator + 1),
  };
}
export type RecycleSortKey = keyof Pick<
  RecycleItem,
  "title" | "deletedAt" | "purgeAt"
>;
export type RecycleFilters = {
  period: RegisterPeriod;
  deadline: "all" | "week";
};

const collator = new Intl.Collator("en-IN", {
  numeric: true,
  sensitivity: "base",
});

const PARSED_TIME_CACHE_LIMIT = 8192;
const parsedTimeCache = new Map<string, number>();

function parsedTime(iso: string): number {
  const cached = parsedTimeCache.get(iso);
  if (cached !== undefined) return cached;
  const ms = Date.parse(iso);
  if (parsedTimeCache.size >= PARSED_TIME_CACHE_LIMIT) {
    const oldest = parsedTimeCache.keys().next().value;
    if (oldest !== undefined) parsedTimeCache.delete(oldest);
  }
  parsedTimeCache.set(iso, ms);
  return ms;
}

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function registerPeriodActive(period: RegisterPeriod) {
  if (period === "all") return false;
  const custom = registerPeriodParts(period);
  return !custom || Boolean(custom.first || custom.last);
}

export function registerPeriodBounds(period: RegisterPeriod, now = new Date()) {
  const custom = registerPeriodParts(period);
  if (custom) return custom;
  if (period === "all") return null;
  const start = new Date(now);
  if (period === "week") start.setDate(start.getDate() - 6);
  if (period === "month") start.setDate(start.getDate() - 29);
  if (period === "this-month") start.setDate(1);
  return { first: localDay(start), last: localDay(now) };
}

function searchWords(search: string): string[] {
  return foldSearch(search.trim()).split(/\s+/).filter(Boolean);
}

// The searchable fields of the row being tested. Filtering runs once per row
// on every keystroke, so one buffer holds them instead of a fresh array per
// row; it is filled and read in the same synchronous pass.
const rowFields: (string | null | undefined)[] = [];
// Lowered copies of the current row's non-empty fields, filled only when the
// search carries more than one word.
const foldedFields: string[] = [];

/**
 * True when every search word appears in at least one field.
 *
 * `searchWords` splits on whitespace, so no word can contain any. A match
 * therefore always sits inside a single field, and testing the fields one at a
 * time answers exactly what testing them joined by spaces answers, without
 * building that string. Missing and empty fields are skipped, so a row never
 * matches the literal text "undefined".
 */
function matchesSearch(
  words: readonly string[],
  fields: readonly (string | null | undefined)[],
): boolean {
  const wordCount = words.length;
  const first = words[0];
  let foldedCount = 0;
  for (let index = 0; index < fields.length; index += 1) {
    const value = fields[index];
    if (typeof value !== "string" || value.length === 0) continue;
    const folded = foldSearch(value);
    if (wordCount === 1) {
      // Typing one word is the common case: the first field that contains it
      // ends the scan and no other field is lowered.
      if (folded.includes(first)) return true;
      continue;
    }
    foldedFields[foldedCount] = folded;
    foldedCount += 1;
  }
  if (wordCount === 1) return false;
  foldedFields.length = foldedCount;
  for (let wordIndex = 0; wordIndex < wordCount; wordIndex += 1) {
    const word = words[wordIndex];
    let found = false;
    for (let index = 0; index < foldedCount; index += 1) {
      if (foldedFields[index].includes(word)) {
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  return true;
}

/** Keeps a recycle-bin row's search fields in one shape for `matchesSearch`. */
function matchesRecycleItem(
  words: readonly string[],
  item: RecycleItem,
): boolean {
  rowFields[0] = item.title;
  rowFields[1] = item.description;
  rowFields.length = 2;
  return matchesSearch(words, rowFields);
}

function compare(
  a: string | number | null,
  b: string | number | null,
  direction: "asc" | "desc",
): number {
  // Missing references stay at the bottom even when the direction reverses.
  if (a === null || a === "") return b === null || b === "" ? 0 : 1;
  if (b === null || b === "") return -1;
  const result =
    typeof a === "number" && typeof b === "number"
      ? a - b
      : collator.compare(String(a), String(b));
  return direction === "asc" ? result : -result;
}

export function selectRecycleItems(
  items: readonly RecycleItem[],
  search: string,
  filters: RecycleFilters,
  sort: RegisterSort<RecycleSortKey>,
  now = new Date(),
): RecycleItem[] {
  const words = searchWords(search);
  const period = registerPeriodBounds(filters.period, now);
  const start = now.getTime();
  const deadline = new Date(now).setDate(now.getDate() + 7);
  const matching: RecycleItem[] = [];
  for (const item of items) {
    if (words.length && !matchesRecycleItem(words, item)) continue;
    if (period) {
      const day = localDay(new Date(parsedTime(item.deletedAt)));
      if (period.first && day < period.first) continue;
      if (period.last && day > period.last) continue;
    }
    if (filters.deadline !== "all") {
      const purgeAt = item.purgeAt !== null ? parsedTime(item.purgeAt) : null;
      if (!(purgeAt !== null && purgeAt >= start && purgeAt <= deadline))
        continue;
    }
    matching.push(item);
  }
  if (sort.key === "title") {
    return matching.sort(
      (a, b) =>
        compare(a.title, b.title, sort.direction) ||
        parsedTime(b.deletedAt) - parsedTime(a.deletedAt) ||
        collator.compare(a.id, b.id),
    );
  }
  if (sort.key === "purgeAt") {
    return matching.sort(
      (a, b) =>
        compare(
          a.purgeAt !== null ? parsedTime(a.purgeAt) : null,
          b.purgeAt !== null ? parsedTime(b.purgeAt) : null,
          sort.direction,
        ) ||
        parsedTime(b.deletedAt) - parsedTime(a.deletedAt) ||
        collator.compare(a.id, b.id),
    );
  }
  return matching.sort((a, b) => {
    const aDeleted = parsedTime(a.deletedAt);
    const bDeleted = parsedTime(b.deletedAt);
    return (
      compare(aDeleted, bDeleted, sort.direction) ||
      bDeleted - aDeleted ||
      collator.compare(a.id, b.id)
    );
  });
}
