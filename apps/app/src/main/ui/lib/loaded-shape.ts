import { registerDataCache } from "@kataria-syntex/app-core/data-caches";

/**
 * What each list looked like the last time it loaded on this device: how many
 * rows it held, and the column widths its table painted. A loading frame reads
 * it so an empty list waits as an empty list and a full one waits at its own
 * size, instead of every list waiting as the same four grey rows.
 *
 * It holds counts and widths only, never a record, and it is wiped with every
 * other account cache.
 */
const STORAGE_KEY = "loaded-shape";

type LoadedShape = {
  rows: Record<string, number>;
  widths: Record<string, { at: number; columns: readonly number[] }>;
};

let shape: LoadedShape | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function read(): LoadedShape {
  if (shape) return shape;
  const next: LoadedShape = { rows: {}, widths: {} };
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    );
    if (isRecord(stored)) {
      if (isRecord(stored.rows)) {
        for (const [key, count] of Object.entries(stored.rows))
          if (typeof count === "number") next.rows[key] = count;
      }
      if (isRecord(stored.widths)) {
        for (const [key, entry] of Object.entries(stored.widths)) {
          if (!isRecord(entry) || typeof entry.at !== "number") continue;
          const { columns } = entry;
          if (
            Array.isArray(columns) &&
            columns.every((width) => typeof width === "number")
          )
            next.widths[key] = { at: entry.at, columns };
        }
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

/** Keeps how many rows a list holds, before any search or filter. */
export function rememberLoadedRows(list: string, count: number) {
  const current = read();
  if (current.rows[list] === count) return;
  write({ ...current, rows: { ...current.rows, [list]: count } });
}

/**
 * How many rows a list's loading frame draws: what it held last time, up to a
 * screenful, or `fallback` for a list this device has not loaded yet.
 */
export function loadingRows(list: string, fallback = 4, most = 8): number {
  const known = read().rows[list];
  return known === undefined ? fallback : Math.min(Math.max(known, 0), most);
}

export function rememberColumnWidths(
  table: string,
  at: number,
  columns: readonly number[],
) {
  const current = read();
  const known = current.widths[table];
  if (
    known?.at === at &&
    known.columns.length === columns.length &&
    known.columns.every((width, index) => width === columns[index])
  )
    return;
  write({
    ...current,
    widths: { ...current.widths, [table]: { at, columns } },
  });
}

export function loadedColumnWidths(
  table: string,
  at: number,
): readonly number[] | null {
  const known = read().widths[table];
  return known?.at === at ? known.columns : null;
}

export function clearLoadedShape() {
  shape = { rows: {}, widths: {} };
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing is stored.
  }
}

registerDataCache(clearLoadedShape);
