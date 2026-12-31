import { addDays, indiaDay } from "@kataria-syntex/shared/india-time";
import type { RecycleItem } from "@kataria-syntex/shared/business";

export type RegisterSort<Key extends string> = {
  key: Key;
  direction: "asc" | "desc";
};

export type RegisterPeriod =
  | "all"
  | "today"
  | "week"
  | "month"
  | "this-month"
  | `custom:${string}:${string}`;

const CUSTOM_PERIOD_PREFIX = "custom:";

export function makeCustomRegisterPeriod(
  first: string,
  last: string,
): RegisterPeriod {
  return `${CUSTOM_PERIOD_PREFIX}${first}:${last}`;
}

export function registerPeriodParts(period: string) {
  if (!period.startsWith(CUSTOM_PERIOD_PREFIX)) return null;
  const value = period.slice(CUSTOM_PERIOD_PREFIX.length);
  const separator = value.indexOf(":");
  if (separator < 0) return { first: "", last: "" };
  return {
    first: value.slice(0, separator),
    last: value.slice(separator + 1),
  };
}
export type RecycleSortKey = keyof Pick<
  RecycleItem,
  "title" | "deletedAt" | "purgeAt"
>;
export type RecycleFilters = {
  period: RegisterPeriod;
  deadline: "all" | "week";
};

export function registerPeriodActive(period: RegisterPeriod) {
  if (period === "all") return false;
  const custom = registerPeriodParts(period);
  return !custom || Boolean(custom.first || custom.last);
}

export function registerPeriodBounds(period: RegisterPeriod, now = new Date()) {
  const custom = registerPeriodParts(period);
  if (custom) return custom;
  if (period === "all") return null;
  const last = indiaDay(now);
  const first =
    period === "week"
      ? addDays(last, -6)
      : period === "month"
        ? addDays(last, -29)
        : period === "this-month"
          ? `${last.slice(0, 8)}01`
          : last;
  return { first, last };
}
