import type { SearchCategory } from "./search-categories";
export {
  SEARCH_CATEGORIES,
  SERVER_SEARCH_CATEGORIES,
  type SearchCategory,
  type ServerSearchCategory,
} from "./search-categories";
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
  job_work: SearchHit[];
  challans: SearchHit[];
  masters: SearchHit[];
};
