import type { RawEntry, RecycleItem } from "@kataria-syntex/shared";

export type RegisterSort<Key extends string> = {
  key: Key;
  direction: "asc" | "desc";
};

export type RegisterPeriod = "all" | "today" | "week" | "month" | "this-month";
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

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function inPeriod(day: string, period: RegisterPeriod, now: Date): boolean {
  if (period === "all") return true;
  const start = new Date(now);
  if (period === "week") start.setDate(start.getDate() - 6);
  if (period === "month") start.setDate(start.getDate() - 29);
  if (period === "this-month") start.setDate(1);
  return day >= localDay(start) && day <= localDay(now);
}

function searchWords(search: string): string[] {
  return search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
}

function matchesSearch(words: string[], values: (string | null)[]): boolean {
  const text = values
    .filter((value) => value !== null)
    .join(" ")
    .toLocaleLowerCase();
  return words.every((word) => text.includes(word));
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
  return entries
    .filter(
      (entry) =>
        (!filters.supplierId || entry.supplierId === filters.supplierId) &&
        (!filters.ownerId || entry.ownerId === filters.ownerId) &&
        (!filters.denier || entry.denier === filters.denier) &&
        inPeriod(entry.date, filters.period, now) &&
        matchesSearch(words, [
          entry.supplierName,
          entry.ownerName,
          entry.lotNo,
          entry.denier,
          entry.challanNo,
          entry.notes,
        ]),
    )
    .sort(
      (a, b) =>
        compare(a[sort.key], b[sort.key], sort.direction) ||
        b.date.localeCompare(a.date) ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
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
  const deadline = new Date(now);
  deadline.setDate(deadline.getDate() + 7);
  const value = (item: RecycleItem) => {
    const field = item[sort.key];
    return sort.key === "title"
      ? item.title
      : field === null
        ? null
        : Date.parse(field);
  };
  return items
    .filter(
      (item) =>
        inPeriod(localDay(new Date(item.deletedAt)), filters.period, now) &&
        (filters.deadline === "all" ||
          (item.purgeAt !== null &&
            Date.parse(item.purgeAt) >= now.getTime() &&
            Date.parse(item.purgeAt) <= deadline.getTime())) &&
        matchesSearch(words, [item.title, item.description]),
    )
    .sort(
      (a, b) =>
        compare(value(a), value(b), sort.direction) ||
        Date.parse(b.deletedAt) - Date.parse(a.deletedAt) ||
        collator.compare(a.id, b.id),
    );
}
