import type { RawEntry, RecycleItem } from "@kataria-syntex/shared";

export type RegisterSort<Key extends string> = {
  key: Key;
  direction: "asc" | "desc";
};

type RegisterPeriod = "all" | "today" | "week" | "month" | "this-month";
export type RawEntrySortKey = keyof Pick<
  RawEntry,
  "supplierName" | "lotNo" | "ownerName" | "date" | "netKg"
>;
export type RecycleSortKey = keyof Pick<
  RecycleItem,
  "title" | "deletedAt" | "purgeAt"
>;
export type RawEntryFilters = Pick<RawEntry, "ownerId"> & {
  supplierId: string;
  denier: NonNullable<RawEntry["denier"]>;
  period: RegisterPeriod;
};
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

export function registerPeriodBounds(period: RegisterPeriod, now = new Date()) {
  if (period === "all") return null;
  const start = new Date(now);
  if (period === "week") start.setDate(start.getDate() - 6);
  if (period === "month") start.setDate(start.getDate() - 29);
  if (period === "this-month") start.setDate(1);
  return { first: localDay(start), last: localDay(now) };
}

function searchWords(search: string): string[] {
  return search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
}

function matchesSearch(words: string[], values: (string | null)[]): boolean {
  let text = "";
  for (const value of values) {
    if (value !== null) text = text ? `${text} ${value}` : value;
  }
  const haystack = text.toLocaleLowerCase();
  for (const word of words) {
    if (!haystack.includes(word)) return false;
  }
  return true;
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

export function selectRawEntries(
  entries: readonly RawEntry[],
  search: string,
  filters: RawEntryFilters,
  sort: RegisterSort<RawEntrySortKey>,
  now = new Date(),
): RawEntry[] {
  const words = searchWords(search);
  const period = registerPeriodBounds(filters.period, now);
  const matching: RawEntry[] = [];
  for (const entry of entries) {
    if (
      (filters.supplierId && entry.supplierId !== filters.supplierId) ||
      (filters.ownerId && entry.ownerId !== filters.ownerId) ||
      (filters.denier && entry.denier !== filters.denier) ||
      (period && (entry.date < period.first || entry.date > period.last)) ||
      (words.length > 0 &&
        !matchesSearch(words, [
          entry.entryKind === "opening_stock" ? "opening stock" : null,
          entry.creditNoteWithStock ? "credit note" : null,
          entry.supplierName,
          entry.ownerName,
          entry.lotNo,
          entry.denier,
          entry.doNo,
          entry.challanNo,
          entry.invoiceNo,
          entry.notes,
        ]))
    ) {
      continue;
    }
    matching.push(entry);
  }
  return matching.sort(
    (a, b) =>
      compare(a[sort.key], b[sort.key], sort.direction) ||
      b.date.localeCompare(a.date) ||
      parsedTime(b.createdAt) - parsedTime(a.createdAt) ||
      collator.compare(a.id, b.id),
  );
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
    if (words.length && !matchesSearch(words, [item.title, item.description]))
      continue;
    if (period) {
      const day = localDay(new Date(parsedTime(item.deletedAt)));
      if (day < period.first || day > period.last) continue;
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
