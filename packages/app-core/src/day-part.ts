import { INDIA_TIME_ZONE, indiaDay } from "@kataria-syntex/shared/india-time";
import { once } from "@kataria-syntex/shared/once";

/** The part of the working day a greeting speaks of. There is no night. */
type DayPart = "morning" | "afternoon" | "evening";

const WEEKDAY_FORMAT = once(
  () =>
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "UTC",
      weekday: "long",
    }),
);
const HOUR_FORMAT = once(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: INDIA_TIME_ZONE,
      hour: "2-digit",
      hourCycle: "h23",
    }),
);

/** Morning from 4 am, afternoon from 12 noon, evening from 5 pm, India time. */
export function dayPart(at: Date): DayPart {
  const hour = Number(HOUR_FORMAT().format(at));
  if (hour >= 4 && hour < 12) return "morning";
  return hour >= 12 && hour < 17 ? "afternoon" : "evening";
}

/** The day of the week in India, such as `"Friday"`. */
export const weekday = (at: Date): string =>
  WEEKDAY_FORMAT().format(new Date(`${indiaDay(at)}T00:00:00Z`));
