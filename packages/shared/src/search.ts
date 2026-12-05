import { array, object, string, enum as zEnum } from "zod";
import { SEARCH_CATEGORIES, SERVER_SEARCH_CATEGORIES } from "./search-core";
export * from "./search-core";
export const searchCategorySchema = zEnum(SEARCH_CATEGORIES);
export const serverSearchCategorySchema = zEnum(SERVER_SEARCH_CATEGORIES);
export const searchQuerySchema = object({
  company: string().trim().min(1).optional(),
  q: string().trim().min(1).max(100),
  category: serverSearchCategorySchema.optional(),
});
export const searchHitSchema = object({
  id: string(),
  category: searchCategorySchema,
  title: string(),
  subtitle: string().optional(),
  badge: string().optional(),
  href: string(),
});
export const searchResponseSchema = object({
  orders: array(searchHitSchema),
  receipts: array(searchHitSchema),
  sends: array(searchHitSchema),
  arrivals: array(searchHitSchema),
  packing: array(searchHitSchema),
  challans: array(searchHitSchema),
  color_recipes: array(searchHitSchema),
  masters: array(searchHitSchema),
});
