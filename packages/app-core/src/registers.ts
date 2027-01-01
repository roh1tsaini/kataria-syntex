import type { RecycleItem } from "@kataria-syntex/shared/business";

export type RegisterSort<Key extends string> = {
  key: Key;
  direction: "asc" | "desc";
};

export type RecycleSortKey = keyof Pick<
  RecycleItem,
  "title" | "deletedAt" | "purgeAt"
>;
export type RecycleFilters = {
  deadline: "all" | "week";
};
