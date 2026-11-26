import { z } from "zod";
import { SEARCH_CATEGORIES, SERVER_SEARCH_CATEGORIES } from "./search-core";
export * from "./search-core";
export const searchCategorySchema = z.enum(SEARCH_CATEGORIES);
export const serverSearchCategorySchema = z.enum(SERVER_SEARCH_CATEGORIES);
export const searchQuerySchema = z.object({
  company: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).max(100),
  category: serverSearchCategorySchema.optional(),
});
export const searchHitSchema = z.object({
  id: z.string(),
  category: searchCategorySchema,
  title: z.string(),
  subtitle: z.string().optional(),
  badge: z.string().optional(),
  href: z.string(),
});
export const searchResponseSchema = z.object({
  orders: z.array(searchHitSchema),
  receipts: z.array(searchHitSchema),
  sends: z.array(searchHitSchema),
  arrivals: z.array(searchHitSchema),
  packing: z.array(searchHitSchema),
  challans: z.array(searchHitSchema),
  color_recipes: z.array(searchHitSchema),
  masters: z.array(searchHitSchema),
});
