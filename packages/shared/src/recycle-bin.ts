import {
  array,
  iso,
  number,
  object,
  string,
  union,
  enum as zEnum,
  null as zNull,
} from "zod";
import type { output as ZodOutput, ZodType } from "zod";
import type { RecycleItem } from "./business";

export const recycleBinEntitySchema = zEnum([
  "raw_entry",
  "order",
  "packing",
  "challan",
  "color_recipe",
]);

export const recycleBinItemSchema = object({
  entity: recycleBinEntitySchema,
  id: string().min(1).max(64),
  title: string(),
  description: string(),
  companyName: string().nullable(),
  deletedAt: string(),
  purgeAt: string().nullable(),
}) satisfies ZodType<RecycleItem>;

export const recycleBinSortSchema = zEnum(["deletedAt", "title", "purgeAt"]);
export type RecycleBinSortKey = ZodOutput<typeof recycleBinSortSchema>;

export const recycleBinDeadlineSchema = zEnum(["all", "week"]);
export type RecycleBinDeadlineFilter = ZodOutput<
  typeof recycleBinDeadlineSchema
>;

export const recycleBinCriteriaSchema = object({
  q: string().trim().max(1000).optional(),
  deletedAfter: iso.datetime().optional(),
  deletedBefore: iso.datetime().optional(),
  deadline: recycleBinDeadlineSchema.default("all"),
  sort: recycleBinSortSchema.default("deletedAt"),
  direction: zEnum(["asc", "desc"]).default("desc"),
});
export type RecycleBinCriteria = ZodOutput<typeof recycleBinCriteriaSchema>;

export const recycleBinCursorSchema = object({
  scope: string().length(43),
  entity: recycleBinEntitySchema,
  id: string().min(1).max(64),
  deletedAt: string().min(1).max(30),
  value: union([string().max(500), zNull()]).optional(),
  edge: zEnum(["next", "prev"]).optional(),
});
export type RecycleBinCursor = ZodOutput<typeof recycleBinCursorSchema>;

export const recycleBinPageSchema = object({
  items: array(recycleBinItemSchema),
  summary: object({
    count: number().int().nonnegative(),
    total: number().int().nonnegative(),
  }),
  nextCursor: recycleBinCursorSchema.nullable(),
  prevCursor: recycleBinCursorSchema.nullable(),
});
export type RecycleBinPage = ZodOutput<typeof recycleBinPageSchema>;
