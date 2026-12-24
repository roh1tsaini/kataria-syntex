/**
 * Human-readable formatting for update/download progress, one source of
 * truth for every shell (blocking dialog, Settings row,
 * Electron toast copy, Android update surfaces).
 *
 * The readout shows percent and total size only: "34% · 38.1 MB". How much
 * has moved and how long is left changes every tick and adds noise a browser
 * download bar already gives the user; on Electron the transferred figure was
 * the one that ran to 1092% against a 100 MB total. Percent is the progress,
 * size is the scale.
 */

export type UpdateProgress = {
  /** 0–100, rounded by the UI. */
  percent: number;
  /** 0 when the source can't know the size, and the readout hides the size then. */
  totalBytes: number;
};

const BYTE_UNITS = ["B", "kB", "MB", "GB", "TB"] as const;

/** "38.1 MB", "384 kB", "1.1 GB": decimal (1000-based) units, like a
 * browser's download manager. Zero/negative/unknown → "0 kB". */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 kB";
  const exp = Math.min(
    BYTE_UNITS.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1000)),
  );
  const value = bytes / 1000 ** exp;
  const text = value >= 100 ? Math.round(value).toString() : value.toFixed(1);
  return `${text} ${BYTE_UNITS[exp]}`;
}

/** The one-line progress readout: "34% · 38.1 MB".
 * An unknown total drops the size clause instead of guessing. */
export function formatUpdateProgress(p: UpdateProgress): string {
  const parts = [`${Math.round(p.percent)}%`];
  if (p.totalBytes > 0) parts.push(formatBytes(p.totalBytes));
  return parts.join(" · ");
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const DAY_FORMAT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const DAY_CACHE_MAX = 512;
const dayCache = new Map<string, string>();

const fmtDate = (iso: string): string => {
  const cached = dayCache.get(iso);
  if (cached !== undefined) return cached;
  // Date-only strings ("2026-09-03") parse as UTC midnight, so construct the
  // date from its parts so timezones west of UTC don't render the previous
  // day.
  const dateOnly = DATE_ONLY.test(iso);
  const d = dateOnly
    ? new Date(
        Number(iso.slice(0, 4)),
        Number(iso.slice(5, 7)) - 1,
        Number(iso.slice(8, 10)),
      )
    : new Date(iso);
  const formatted = Number.isNaN(d.getTime())
    ? "Invalid Date"
    : DAY_FORMAT.format(d);
  if (dayCache.size >= DAY_CACHE_MAX) {
    const oldest = dayCache.keys().next().value;
    if (oldest !== undefined) dayCache.delete(oldest);
  }
  dayCache.set(iso, formatted);
  return formatted;
};

/** Fresh end of a timestamp: "Active now" (or the caller's `freshLabel`),
 * "12 min ago", "3 hr ago", "Yesterday". Anything older falls back to
 * fmtDate, so a stale device never reads as a vague "long ago". */
export const fmtRelative = (
  iso: string,
  opts: { now?: Date; freshLabel?: string } = {},
): string => {
  const now = opts.now ?? new Date();
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "Unknown";
  const mins = Math.floor((now.getTime() - then) / 60_000);
  if (mins < 1) return opts.freshLabel ?? "Active now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  if (hrs < 48) return "Yesterday";
  return fmtDate(iso);
};

/** The one calendar-day formatter for stored `YYYY-MM-DD` values: "19/10/2026"
 * (date-only strings never parse as UTC). Timestamps pass through the same
 * shape. */
export const fmtDay = (iso: string): string => fmtDate(iso);

/** Weights render up to 3 decimals, trailing zeros trimmed, en-IN grouping:
 * one formatter for every kg figure a person reads. */
const KG_FORMAT = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });

export const fmtKg = (kg: number): string => KG_FORMAT.format(kg);

/** Whole counts (rows, pieces, bags) with en-IN grouping. Hoisted because
 * register footers format several figures per row. */
const INT_FORMAT = new Intl.NumberFormat("en-IN");

export const fmtInt = (value: number): string => INT_FORMAT.format(value);

/** A grouped count with its own noun: "3 boxes", "1 bag", "2 rejects". The
 * non-breaking space keeps the figure and its noun on one line, so a wrapped
 * line never orphans the number from its unit. */
export function fmtCount(count: number, one: string, many: string): string {
  return `${fmtInt(count)}\u00a0${count === 1 ? one : many}`;
}

/**
 * The one case folding rule for typed search. `toLowerCase` and not
 * `toLocaleLowerCase`: Turkish dotless i would stop a search for "iplik"
 * matching "İplik" on a device that set a Turkish locale, and the registers
 * compare strings that are always ASCII or Devanagari.
 */
export const foldSearch = (value: string): string => value.toLowerCase();
