import { indiaToday } from "@kataria-syntex/shared/india-time";

/** Today in India as `YYYY-MM-DD`, whatever zone the device clock is in. */
export const todayIso = indiaToday;

/** A day at local midnight. Months count from 0 and may run over, as in `Date`;
 *  `new Date(year, …)` would read a year under 100 as 19xx. */
export function localDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setHours(0, 0, 0, 0);
  date.setFullYear(year, month, day);
  return date;
}

/** The stored form of a calendar day. `toISOString` would shift it by a zone. */
export function toIsoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** A stored day at local midnight, or nothing for a day that does not exist. */
export function parseIso(iso: string): Date | undefined {
  const match = /^(?!0000)(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return undefined;
  const date = localDate(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  return toIsoDate(date) === iso ? date : undefined;
}

/** Today in India, as the calendar's own local-midnight day. */
export const todayDate = () => parseIso(todayIso()) ?? new Date();
