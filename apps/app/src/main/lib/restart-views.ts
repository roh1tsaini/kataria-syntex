import { registerDataCache } from "@kataria-syntex/app-core/data-caches";

/**
 * What each open page was showing: its search, filters, sort and scroll place.
 * Pages write here as they change. An update restart saves the open tabs'
 * share of it, and the same pages read it back once in the new version.
 *
 * A name starts with its page's address ("/orders:search"), so a tab that has
 * moved on to another page leaves nothing of the first one behind.
 */
const live = new Map<string, unknown>();
const kept = new Map<string, unknown>();
const keyOf = (slot: string | null, name: string) => `${slot ?? ""}|${name}`;

export function noteView(
  slot: string | null,
  name: string,
  value: unknown,
): void {
  live.set(keyOf(slot, name), value);
}

/** The open page's values in one tab, or on a phone in the one page. */
export function viewsOf(
  slot: string | null,
  path: string,
): Record<string, unknown> {
  const start = keyOf(slot, `${path}:`);
  const views: Record<string, unknown> = {};
  for (const [key, value] of live)
    if (key.startsWith(start)) views[key.slice(keyOf(slot, "").length)] = value;
  return views;
}

export function keepViews(
  slot: string | null,
  views: Record<string, unknown>,
): void {
  for (const [name, value] of Object.entries(views))
    kept.set(keyOf(slot, name), value);
}

/** Same kind of value as the page starts with, so a page that changed its
 *  filters in the new version starts fresh instead of breaking. */
function fits(value: unknown, initial: unknown): boolean {
  if (initial === null) return value === null || typeof value === "string";
  if (typeof value !== typeof initial || value === null) return false;
  if (typeof initial !== "object") return true;
  const mine = Object.keys(initial as object)
    .sort()
    .join();
  return (
    Object.keys(value as object)
      .sort()
      .join() === mine
  );
}

export function keptView<T>(slot: string | null, name: string, initial: T): T {
  const value = kept.get(keyOf(slot, name));
  return value !== undefined && fits(value, initial) ? (value as T) : initial;
}

/** A value is handed over once; the page visited again starts as usual. */
export function dropKeptView(slot: string | null, name: string): void {
  kept.delete(keyOf(slot, name));
}

export function clearViews(): void {
  live.clear();
  kept.clear();
}

// What one person searched for is not the next person's business.
registerDataCache(clearViews);
