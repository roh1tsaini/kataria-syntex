export const SEARCH_CATEGORIES = [
  "orders",
  "receipts",
  "sends",
  "arrivals",
  "packing",
  "challans",
  "color_recipes",
  "masters",
  "settings",
  "actions",
] as const;
export const SERVER_SEARCH_CATEGORIES = [
  "orders",
  "receipts",
  "sends",
  "arrivals",
  "packing",
  "challans",
  "color_recipes",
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
  sends: SearchHit[];
  arrivals: SearchHit[];
  packing: SearchHit[];
  challans: SearchHit[];
  color_recipes: SearchHit[];
  masters: SearchHit[];
};
