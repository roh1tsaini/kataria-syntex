import {
  fmtDay as fmtStoredDay,
  fmtRelative,
} from "@kataria-syntex/shared/format";
import { INDIA_TIME_ZONE } from "@kataria-syntex/shared/india-time";
import { once } from "@kataria-syntex/shared/once";

const TIME_FORMAT = once(
  () =>
    new Intl.DateTimeFormat("en-IN", {
      timeZone: INDIA_TIME_ZONE,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }),
);

const CACHE_MAX = 512;
const dateTimeCache = new Map<string, string>();

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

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

/** A date-only value stands for midnight in India. */
function toDate(value: string | Date): Date | null {
  const text = typeof value === "string" ? value.trim() : "";
  const parsed =
    value instanceof Date
      ? value
      : new Date(DATE_ONLY.test(text) ? `${text}T00:00:00+05:30` : text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatTimeDate(date: Date): string {
  return TIME_FORMAT().format(date).replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Formats a stored `YYYY-MM-DD` day or ISO timestamp as `"24 Nov 2026"`, the
 * day it is or was in India.
 */
export function fmtDay(value: string | Date): string {
  const parsed = toDate(value);
  if (parsed) return fmtStoredDay(parsed.toISOString());
  return typeof value === "string" ? value : "Unknown";
}

/** Formats a timestamp as `"24 Nov 2026, 6:58 pm"`, India time. */
export function fmtDateTime(value: string | Date): string {
  const cached =
    typeof value === "string" ? dateTimeCache.get(value) : undefined;
  if (cached !== undefined) return cached;
  const parsed = toDate(value);
  if (!parsed) return typeof value === "string" ? value : "Unknown";
  const formatted = `${fmtDay(parsed)}, ${formatTimeDate(parsed)}`;
  if (typeof value === "string") setBounded(dateTimeCache, value, formatted);
  return formatted;
}

/** Formats a timestamp's time of day as `"6:58 pm"`. */
export function fmtTime(value: string): string {
  const parsed = toDate(value);
  return parsed ? formatTimeDate(parsed) : value;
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
