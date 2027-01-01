import { fmtDay } from "@kataria-syntex/shared/format";
import { addDays, indiaDay } from "@kataria-syntex/shared/india-time";
import {
  financialYearDisplay,
  financialYearKey,
} from "@kataria-syntex/shared/print-format";

/**
 * The date range a list is read for. One value names it, so it can be kept,
 * compared and turned into days again tomorrow: "last 30 days" moves on with
 * the calendar, while two picked days stay where they are.
 *
 * Every range is whole days in India and includes both its ends.
 */
export type DateRange =
  | "all"
  | "today"
  | "yesterday"
  | "this-month"
  | "last-month"
  | `last:${number}:${RangeUnit}`
  | `month:${string}`
  | `fy:${number}`
  | `days:${string}:${string}`;
export type RangeUnit = "days" | "weeks" | "months";

/** Two inclusive `YYYY-MM-DD` days. Either may be blank for an open end. */
export type RangeDays = { first: string; last: string };
export type RangeChoice = { value: DateRange; label: string };

/** The longest "last" range offered, about ten years. */
const MAX_COUNT: Record<RangeUnit, number> = {
  days: 3650,
  weeks: 520,
  months: 120,
};
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const pad = (value: number) => String(value).padStart(2, "0");

/** The last day of a `YYYY-MM` month. */
const monthEnd = (month: string) => addDays(`${shiftMonth(month, 1)}-01`, -1);

function shiftMonth(month: string, by: number): string {
  const [year = 0, index = 1] = month.split("-").map(Number);
  const total = year * 12 + index - 1 + by;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

/** The first day of the last `count` months ending on `today`. */
function monthsBack(today: string, count: number): string {
  const month = shiftMonth(today.slice(0, 7), -count);
  const day = Math.min(
    Number(today.slice(8)),
    Number(monthEnd(month).slice(8)),
  );
  return addDays(`${month}-${pad(day)}`, 1);
}

/** The year a financial year starts in: 1 April begins a new one. */
const financialYearStart = (day: string) =>
  Number(financialYearKey(day).slice(0, 4));

const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value;

/** Two picked days as a range, in calendar order. One may be blank. */
export function daysRange(first: string, last: string): DateRange {
  if (!first && !last) return "all";
  return first && last && first > last
    ? `days:${last}:${first}`
    : `days:${first}:${last}`;
}

/** The days a range covers, or null for every date. A value this version does
 *  not know, kept from an older one, also reads as every date. */
export function rangeDays(
  range: string,
  today = indiaDay(new Date()),
): RangeDays | null {
  const month = today.slice(0, 7);
  if (range === "today") return { first: today, last: today };
  if (range === "yesterday") {
    const day = addDays(today, -1);
    return { first: day, last: day };
  }
  if (range === "this-month") return { first: `${month}-01`, last: today };
  const [kind, a = "", b = ""] = range.split(":");
  if (range === "last-month" || kind === "month") {
    const named = kind === "month" ? a : shiftMonth(month, -1);
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(named)
      ? { first: `${named}-01`, last: monthEnd(named) }
      : null;
  }
  if (kind === "last") {
    const count = Number(a);
    if (!Number.isInteger(count) || count < 1) return null;
    if (b === "days") return { first: addDays(today, 1 - count), last: today };
    if (b === "weeks")
      return { first: addDays(today, 1 - count * 7), last: today };
    if (b === "months") return { first: monthsBack(today, count), last: today };
    return null;
  }
  if (kind === "fy") {
    const start = Number(a);
    return Number.isInteger(start) && start > 1900
      ? { first: `${start}-04-01`, last: `${start + 1}-03-31` }
      : null;
  }
  if (kind === "days") {
    const first = isDay(a) ? a : "";
    const last = isDay(b) ? b : "";
    return first || last ? { first, last } : null;
  }
  return null;
}

const plural = (count: number, unit: RangeUnit) =>
  count === 1 ? unit.slice(0, -1) : unit;

/** How a range reads on its button and in its list. */
export function rangeLabel(range: string): string {
  const fixed = { today: "Today", yesterday: "Yesterday" }[range];
  if (fixed) return fixed;
  if (range === "this-month") return "This month";
  if (range === "last-month") return "Last month";
  const days = rangeDays(range);
  if (!days) return "Any date";
  const [kind, a = "", b = ""] = range.split(":");
  if (kind === "last") {
    const unit = b as RangeUnit;
    return `Last ${a} ${plural(Number(a), unit)}`;
  }
  if (kind === "month")
    return `${MONTHS[Number(a.slice(5)) - 1]} ${a.slice(0, 4)}`;
  if (kind === "fy")
    return financialYearDisplay(`FY ${financialYearKey(days.first)}`);
  if (!days.first) return `Until ${fmtDay(days.last)}`;
  if (!days.last) return `From ${fmtDay(days.first)}`;
  return daysLabel(days.first, days.last);
}

/** Two days in the fewest words: what both share is said once, at the end. */
function daysLabel(first: string, last: string): string {
  if (first === last) return fmtDay(first);
  const [day = "", month = "", year = ""] = fmtDay(first).split(" ");
  const start = !last.startsWith(first.slice(0, 4))
    ? `${day} ${month} ${year}`
    : last.startsWith(first.slice(0, 7))
      ? day
      : `${day} ${month}`;
  return `${start} to ${fmtDay(last)}`;
}

const choice = (value: DateRange): RangeChoice => ({
  value,
  label: rangeLabel(value),
});

/** The ready choices, then the financial years, newest first. */
export function rangeChoices(today = indiaDay(new Date())): {
  recent: RangeChoice[];
  years: RangeChoice[];
} {
  const year = financialYearStart(today);
  return {
    recent: (
      [
        "all",
        "today",
        "yesterday",
        "last:7:days",
        "last:30:days",
        "this-month",
        "last-month",
      ] as const
    ).map(choice),
    years: [year, year - 1, year - 2].map((start) => choice(`fy:${start}`)),
  };
}

/** One day as a person types it: 31/12/2026, 31-12-26, 31/12 or 31 Dec 2026.
 *  A day without its year is the latest one that is not in the future. */
function typedDate(text: string, today: string): string | null {
  const match =
    /^(\d{1,2})[/. -](\d{1,2})(?:[/. -](\d{4}|\d{2}))?$/.exec(text) ??
    /^(\d{1,2}) ?([a-z]{3,9})\.?,? ?(\d{4}|\d{2})?$/.exec(text);
  if (!match) return null;
  const [, day = "", month = "", year] = match;
  const index = /^\d/.test(month) ? Number(month) : monthNumber(month);
  if (!index) return null;
  const at = (y: number) => `${y}-${pad(index)}-${pad(Number(day))}`;
  if (year) {
    const full = at(Number(year.length === 2 ? `20${year}` : year));
    return isDay(full) ? full : null;
  }
  const thisYear = Number(today.slice(0, 4));
  for (const y of [
    thisYear,
    thisYear - 1,
    thisYear - 2,
    thisYear - 3,
    thisYear - 4,
  ]) {
    const full = at(y);
    if (isDay(full) && full <= today) return full;
  }
  return null;
}

/** 1 to 12 for at least three letters of a month's name, else 0. */
const monthNumber = (text: string) =>
  text.length < 3
    ? 0
    : MONTHS.findIndex((name) => name.toLowerCase().startsWith(text)) + 1;

const lastRange = (count: number, unit: RangeUnit): RangeChoice[] =>
  count >= 1 && count <= MAX_COUNT[unit]
    ? [choice(`last:${count}:${unit}`)]
    : [];

/**
 * What a person may mean by the text typed over the list, best guess first:
 * "30" is days, weeks or months, "6 m" is months, "26" or "2026-27" a
 * financial year, "dec" a month, "31/12" a day and "1 dec to 5 dec" a range.
 * Blank text has no guesses, and the ready choices stand as they are.
 */
export function suggestRanges(
  typed: string,
  today = indiaDay(new Date()),
): RangeChoice[] {
  const text = typed.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return [];
  const found: RangeChoice[] = [];
  const thisYear = financialYearStart(today);
  const addYear = (start: number) => {
    if (start > 1999 && start <= thisYear) found.push(choice(`fy:${start}`));
  };

  const count = /^(?:last )?(\d{1,4})$/.exec(text)?.[1];
  if (count) {
    const value = Number(count);
    if (count.length === 4 && value > 1999) {
      addYear(value);
      addYear(value - 1);
      return found;
    }
    found.push(
      ...lastRange(value, "days"),
      ...lastRange(value, "weeks"),
      ...lastRange(value, "months"),
    );
    if (count.length === 2) addYear(2000 + value);
    return found;
  }

  const unit = /^(?:last )?(\d{1,4}) ?([a-z]+)$/.exec(text);
  if (unit?.[1] && unit[2])
    for (const name of ["days", "weeks", "months"] as const)
      if (name.startsWith(unit[2]))
        found.push(...lastRange(Number(unit[1]), name));

  const year = /^(?:fy ?)?(\d{4}|\d{2})(?: ?[-/] ?(\d{4}|\d{2}))?$/.exec(text);
  if (year?.[1] && (text.startsWith("fy") || year[2])) {
    const start = Number(year[1].length === 2 ? `20${year[1]}` : year[1]);
    const end = year[2] ? Number(year[2].slice(-2)) : (start + 1) % 100;
    if (end === (start + 1) % 100) addYear(start);
  }

  const month = /^([a-z]{3,9})(?: (\d{4}|\d{2}))?$/.exec(text);
  const index = month?.[1] ? monthNumber(month[1]) : 0;
  if (month && index) {
    const current = Number(today.slice(0, 4));
    const years = month[2]
      ? [Number(month[2].length === 2 ? `20${month[2]}` : month[2])]
      : [current, current - 1, current - 2];
    for (const y of years) {
      const named = `${y}-${pad(index)}`;
      if (named <= today.slice(0, 7)) found.push(choice(`month:${named}`));
    }
  }

  const ends = text.split(/ to | - /);
  if (ends.length === 2 && ends[0] && ends[1]) {
    const first = typedDate(ends[0], today);
    const last = typedDate(ends[1], today);
    if (first && last) found.push(choice(daysRange(first, last)));
  } else {
    const day = typedDate(text, today);
    if (day) found.push(choice(daysRange(day, day)));
  }

  const ready = rangeChoices(today);
  for (const item of [...ready.recent, ...ready.years])
    if (
      item.label
        .toLowerCase()
        .replace(/\u00a0/g, " ")
        .startsWith(text)
    )
      found.push(item);
  return found.filter(
    (item, at) => found.findIndex(({ value }) => value === item.value) === at,
  );
}
