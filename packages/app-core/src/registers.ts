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
  const period = registerPeriodBounds(filters.period, now);
  return entries
    .filter(
      (entry) =>
        (!filters.supplierId || entry.supplierId === filters.supplierId) &&
        (!filters.ownerId || entry.ownerId === filters.ownerId) &&
        (!filters.denier || entry.denier === filters.denier) &&
        (!period ||
          (entry.date >= period.first && entry.date <= period.last)) &&
        (!words.length ||
          matchesSearch(words, [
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
          ])),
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
  const period = registerPeriodBounds(filters.period, now);
  const start = now.getTime();
  const deadline = new Date(now).setDate(now.getDate() + 7);
  const matching: {
    item: RecycleItem;
    deletedAt: number;
    sortValue: string | number | null;
  }[] = [];
  for (const item of items) {
    if (words.length && !matchesSearch(words, [item.title, item.description]))
      continue;
    const deletedAt = Date.parse(item.deletedAt);
    if (period) {
      const day = localDay(new Date(deletedAt));
      if (day < period.first || day > period.last) continue;
    }
    const purgeAt =
      item.purgeAt !== null &&
      (filters.deadline !== "all" || sort.key === "purgeAt")
        ? Date.parse(item.purgeAt)
        : null;
    if (
      filters.deadline !== "all" &&
      !(purgeAt !== null && purgeAt >= start && purgeAt <= deadline)
    )
      continue;
    matching.push({
      item,
      deletedAt,
      sortValue:
        sort.key === "title"
          ? item.title
          : sort.key === "purgeAt"
            ? purgeAt
            : deletedAt,
    });
  }
  return matching
    .sort(
      (a, b) =>
        compare(a.sortValue, b.sortValue, sort.direction) ||
        b.deletedAt - a.deletedAt ||
        collator.compare(a.item.id, b.item.id),
    )
    .map(({ item }) => item);
}
