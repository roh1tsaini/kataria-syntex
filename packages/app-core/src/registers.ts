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

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function registerPeriodActive(period: RegisterPeriod) {
  if (period === "all") return false;
  const custom = registerPeriodParts(period);
  return !custom || Boolean(custom.first || custom.last);
}

export function registerPeriodBounds(period: RegisterPeriod, now = new Date()) {
  const custom = registerPeriodParts(period);
  if (custom) return custom;
  if (period === "all") return null;
  const start = new Date(now);
  if (period === "week") start.setDate(start.getDate() - 6);
  if (period === "month") start.setDate(start.getDate() - 29);
  if (period === "this-month") start.setDate(1);
  return { first: localDay(start), last: localDay(now) };
}
