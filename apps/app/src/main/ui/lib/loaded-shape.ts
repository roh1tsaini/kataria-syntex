import { registerDataCache } from "@kataria-syntex/app-core/data-caches";

/**
 * What each list looked like the last time it loaded on this device: how many
 * rows it held. A loading frame reads
 * it so an empty list waits as an empty list and a full one waits at its own
 * size, instead of every list waiting as the same four grey rows.
 *
 * It holds counts, widths and the open company, never a record, and it is wiped with every
 * other account cache.
 */
const STORAGE_KEY = "loaded-shape";

type LoadedShape = {
  /** The company the shapes below are read and written for. */
  company: string;
  /** Its name, for the company pill before the list arrives. */
  companyName: string;
  rows: Record<string, number>;
  /** The height of each of a list's first rows, per layout. */
  heights: Record<string, readonly number[]>;
};

let shape: LoadedShape | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function read(): LoadedShape {
  if (shape) return shape;
  const next: LoadedShape = {
    company: "",
    companyName: "",
    rows: {},
    heights: {},
  };
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    );
    if (isRecord(stored)) {
      if (typeof stored.company === "string") next.company = stored.company;
      if (typeof stored.companyName === "string")
        next.companyName = stored.companyName;
      if (isRecord(stored.rows)) {
        for (const [key, count] of Object.entries(stored.rows))
          if (typeof count === "number") next.rows[key] = count;
      }
      if (isRecord(stored.heights)) {
        for (const [key, heights] of Object.entries(stored.heights))
          if (
            Array.isArray(heights) &&
            heights.every((height) => typeof height === "number")
          )
            next.heights[key] = heights;
      }
    }
  } catch {
    // Unreadable storage only means the plain default frame.
  }
  shape = next;
  return next;
}

function write(next: LoadedShape) {
  shape = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // The memory above still serves this session.
  }
}

/**
 * Each company keeps its own shapes. The last one is remembered, so the frame a
 * start paints before the company list arrives is already the right one.
 */
export function setLoadedShapeCompany(company: string, companyName: string) {
  const current = read();
  if (current.company !== company || current.companyName !== companyName)
    write({ ...current, company, companyName });
}

export const lastCompanyName = () => read().companyName || null;

const keyOf = (name: string) => `${read().company}:${name}`;

/** Keeps how many rows a list holds, before any search or filter. */
export function rememberLoadedRows(list: string, count: number) {
  const current = read();
  const key = keyOf(list);
  if (current.rows[key] === count) return;
  write({ ...current, rows: { ...current.rows, [key]: count } });
}

/**
 * How many rows a list's loading frame draws: what it held last time, up to a
 * screenful, or `fallback` for a list this device has not loaded yet.
 */
export function loadingRows(list: string, fallback = 4, most = 8): number {
  const known = read().rows[keyOf(list)];
  return known === undefined ? fallback : Math.min(Math.max(known, 0), most);
}

const FIRST_ROWS = 8;
const heightsKey = (list: string, phone: boolean) =>
  keyOf(`${list} ${phone ? "cards" : "rows"}`);

/**
 * Keeps how tall a list's first rows are, read from the rows on screen. A name
 * that wraps or an order with a note makes a taller row, and its loading frame
 * stands at that height too.
 */
export function rememberRowHeights(
  list: string,
  phone: boolean,
  rows: Iterable<Element>,
) {
  const heights: number[] = [];
  for (const row of rows) {
    if (heights.length === FIRST_ROWS) break;
    // A list scrolled away from its top does not show its first rows.
    const index = row.getAttribute("data-index");
    if (index !== null && Number(index) !== heights.length) return;
    heights.push(Math.round(row.getBoundingClientRect().height));
  }
  if (heights.length === 0 || heights.includes(0)) return;
  const current = read();
  const key = heightsKey(list, phone);
  if (current.heights[key]?.join() === heights.join()) return;
  write({ ...current, heights: { ...current.heights, [key]: heights } });
}

export function loadedRowHeights(
  list: string,
  phone: boolean,
): readonly number[] {
  return read().heights[heightsKey(list, phone)] ?? [];
}

export function clearLoadedShape() {
  shape = { company: "", companyName: "", rows: {}, heights: {} };
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing is stored.
  }
}

registerDataCache(clearLoadedShape);
