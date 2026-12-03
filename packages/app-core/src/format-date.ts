import { fmtRelative } from "@kataria-syntex/shared/format";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const DAY_FORMAT = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const TIME_FORMAT = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const CACHE_MAX = 512;
const dayCache = new Map<string, string>();
const timeCache = new Map<string, string>();
const dateTimeCache = new Map<string, string>();

function setBounded(
  cache: Map<string, string>,
  key: string,
  value: string,
): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

function toDate(value: string | Date): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = DATE_ONLY.exec(trimmed);
  const parsed = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatTimeDate(date: Date): string {
  return TIME_FORMAT.format(date).replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Formats a stored `YYYY-MM-DD` day or ISO timestamp as `"24 Nov 2026"`.
 * Date-only values stay in local time and never shift across timezones.
 */
export function fmtDay(value: string | Date): string {
  if (typeof value === "string") {
    const cached = dayCache.get(value);
    if (cached !== undefined) return cached;
    const parsed = toDate(value);
    if (!parsed) return value;
    const formatted = DAY_FORMAT.format(parsed);
    setBounded(dayCache, value, formatted);
    return formatted;
  }
  if (Number.isNaN(value.getTime())) return "Unknown";
  return DAY_FORMAT.format(value);
}

/** Formats a timestamp as 12-hour local time, e.g. `"6:58 pm"`. */
export function fmtTime(value: string | Date): string {
  if (typeof value === "string") {
    const cached = timeCache.get(value);
    if (cached !== undefined) return cached;
    const parsed = toDate(value);
    if (!parsed) return value;
    const formatted = formatTimeDate(parsed);
    setBounded(timeCache, value, formatted);
    return formatted;
  }
  if (Number.isNaN(value.getTime())) return "Unknown";
  return formatTimeDate(value);
}

/** Formats a timestamp as `"24 Nov 2026, 6:58 pm"`. */
export function fmtDateTime(value: string | Date): string {
  if (typeof value === "string") {
    const cached = dateTimeCache.get(value);
    if (cached !== undefined) return cached;
    const parsed = toDate(value);
    if (!parsed) return value;
    const formatted = `${DAY_FORMAT.format(parsed)}, ${formatTimeDate(parsed)}`;
    setBounded(dateTimeCache, value, formatted);
    return formatted;
  }
  if (Number.isNaN(value.getTime())) return "Unknown";
  return `${DAY_FORMAT.format(value)}, ${formatTimeDate(value)}`;
}

export type RelativeTime = {
  /** Short relative label such as `"6 min ago"`, `"Yesterday"`, or `"24 Nov 2026"`. */
  text: string;
  /** Exact timestamp such as `"24 Nov 2026, 6:58 pm"`, suitable for a `title` attribute. */
  exact: string;
};

/**
 * Formats a timestamp as a relative label paired with its exact date and time
 * for hover or long-press `title` tooltips.
 */
export function fmtRelativeTime(
  value: string | Date,
  opts: { now?: Date; freshLabel?: string } = {},
): RelativeTime {
  const parsed = toDate(value);
  if (!parsed) {
    const fallback = typeof value === "string" && value ? value : "Unknown";
    return { text: fallback, exact: fallback };
  }
  const iso = parsed.toISOString();
  return {
    text: fmtRelative(iso, {
      now: opts.now,
      freshLabel: opts.freshLabel ?? "Just now",
    }),
    exact: fmtDateTime(parsed),
  };
}
