export const SEARCH_CATEGORIES = [
  "orders",
  "receipts",
  "challans",
  "arrivals",
  "masters",
  "settings",
  "actions",
] as const;
export const SERVER_SEARCH_CATEGORIES = [
  "orders",
  "receipts",
  "challans",
  "arrivals",
  "masters",
] as const;
export type SearchCategory = (typeof SEARCH_CATEGORIES)[number];
export type ServerSearchCategory = (typeof SERVER_SEARCH_CATEGORIES)[number];
export type SearchHit = {
  id: string;
  category: SearchCategory;
  title: string;
  subtitle?: string;
  badge?: string;
  href: string;
};
export type SearchResponse = {
  orders: SearchHit[];
  receipts: SearchHit[];
  challans: SearchHit[];
  arrivals: SearchHit[];
  masters: SearchHit[];
};
