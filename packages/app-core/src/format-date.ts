import { fmtDay as sharedFmtDay, fmtRelative } from "@kataria-syntex/shared";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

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

/**
 * Formats a stored `YYYY-MM-DD` day or ISO timestamp as `"24 Nov 2026"`.
 * Date-only values stay in local time and never shift across timezones.
 */
export function fmtDay(value: string | Date): string {
  if (typeof value === "string") {
    const parsed = toDate(value);
    if (!parsed) return value;
    return sharedFmtDay(value);
  }
  if (Number.isNaN(value.getTime())) return "Unknown";
  return value.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Formats a timestamp as 12-hour local time, e.g. `"6:58 pm"`. */
export function fmtTime(value: string | Date): string {
  const parsed = toDate(value);
  if (!parsed) return typeof value === "string" ? value : "Unknown";
  return parsed
    .toLocaleTimeString("en-IN", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Formats a timestamp as `"24 Nov 2026, 6:58 pm"`. */
export function fmtDateTime(value: string | Date): string {
  const parsed = toDate(value);
  if (!parsed) return typeof value === "string" ? value : "Unknown";
  return `${fmtDay(parsed)}, ${fmtTime(parsed)}`;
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
