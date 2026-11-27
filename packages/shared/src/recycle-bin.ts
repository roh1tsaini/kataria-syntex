import { z } from "zod";
import type { RecycleItem } from "./business";

export const recycleBinEntitySchema = z.enum([
  "raw_entry",
  "order",
  "packing",
  "challan",
  "color_recipe",
]);

export const recycleBinItemSchema = z.object({
  entity: recycleBinEntitySchema,
  id: z.string().min(1).max(64),
  title: z.string(),
  description: z.string(),
  companyName: z.string().nullable(),
  deletedAt: z.string(),
  purgeAt: z.string().nullable(),
}) satisfies z.ZodType<RecycleItem>;

export const recycleBinSortSchema = z.enum(["deletedAt", "title", "purgeAt"]);
export type RecycleBinSortKey = z.output<typeof recycleBinSortSchema>;

export const recycleBinDeadlineSchema = z.enum(["all", "week"]);
export type RecycleBinDeadlineFilter = z.output<
  typeof recycleBinDeadlineSchema
>;

export const recycleBinCriteriaSchema = z.object({
  q: z.string().trim().max(1000).optional(),
  deletedAfter: z.iso.datetime().optional(),
  deletedBefore: z.iso.datetime().optional(),
  deadline: recycleBinDeadlineSchema.default("all"),
  sort: recycleBinSortSchema.default("deletedAt"),
  direction: z.enum(["asc", "desc"]).default("desc"),
});
export type RecycleBinCriteria = z.output<typeof recycleBinCriteriaSchema>;

export const recycleBinCursorSchema = z.object({
  scope: z.string().length(43),
  entity: recycleBinEntitySchema,
  id: z.string().min(1).max(64),
  deletedAt: z.string().min(1).max(30),
  value: z.union([z.string().max(500), z.null()]).optional(),
  edge: z.enum(["next", "prev"]).optional(),
});
export type RecycleBinCursor = z.output<typeof recycleBinCursorSchema>;

export const recycleBinPageSchema = z.object({
  items: z.array(recycleBinItemSchema),
  summary: z.object({
    count: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  nextCursor: recycleBinCursorSchema.nullable(),
  prevCursor: recycleBinCursorSchema.nullable(),
});
export type RecycleBinPage = z.output<typeof recycleBinPageSchema>;
