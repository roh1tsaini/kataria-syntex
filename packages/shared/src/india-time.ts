/**
 * India's calendar. The business runs on India time, so "today", a printed
 * time and the day of a saved change never follow the clock zone of the phone,
 * the PC or the server. India keeps one offset all year.
 */
export const INDIA_TIME_ZONE = "Asia/Kolkata";

const INDIA_OFFSET_MS = 330 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** The day in India at a moment, as `YYYY-MM-DD`; blank for a broken value. */
export function indiaDay(at: Date | string | number): string {
  const time = new Date(at).getTime();
  return Number.isFinite(time)
    ? new Date(time + INDIA_OFFSET_MS).toISOString().slice(0, 10)
    : "";
}

/** The first and last moment of a `YYYY-MM-DD` day in India, as UTC
 *  timestamps in the form saved changes are stored in. */
export const indiaDayStart = (day: string): string =>
  new Date(Date.parse(`${day}T00:00:00.000+05:30`)).toISOString();
export const indiaDayEnd = (day: string): string =>
  new Date(Date.parse(`${day}T23:59:59.999+05:30`)).toISOString();

/** Today in India as `YYYY-MM-DD`. */
export const indiaToday = (): string => indiaDay(Date.now());

/** A `YYYY-MM-DD` day moved by whole days. */
export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
