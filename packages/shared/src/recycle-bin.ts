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
import { SWATCH_HEX_REGEX } from "./color-recipes";

/**
 * Every entity the recycle bin can list.
 *
 * Operational entities (`order`, `packing`, `challan`, `job_work_send`,
 * `job_work_receive`) filter by `criteria.company`. Master entities
 * (`company`, `party`, `quality`, `color`, `tare_item`) and `color_recipe`
 * are shared across firms and list with `companyName: null`.
 */
export const RECYCLE_BIN_ENTITIES = [
  "order",
  "packing",
  "challan",
  "job_work_send",
  "job_work_receive",
  "color_recipe",
  "company",
  "party",
  "quality",
  "color",
  "tare_item",
] as const;
export type RecycleBinEntity = (typeof RECYCLE_BIN_ENTITIES)[number];

/** Entities scoped to one active firm through `criteria.company`. */
export const OPERATIONAL_RECYCLE_BIN_ENTITIES = [
  "order",
  "packing",
  "challan",
  "job_work_send",
  "job_work_receive",
] as const;

/** Entities shared across firms, always listed with `companyName: null`. */
export const SHARED_RECYCLE_BIN_ENTITIES = [
  "company",
  "party",
  "quality",
  "color",
  "tare_item",
  "color_recipe",
] as const;

export const recycleBinEntitySchema = zEnum(RECYCLE_BIN_ENTITIES);

export const recycleBinItemSchema = object({
  entity: recycleBinEntitySchema,
  id: string().min(1).max(64),
  title: string(),
  description: string(),
  companyName: string().nullable(),
  deletedAt: string(),
  purgeAt: string().nullable(),
  swatchHex: string().regex(SWATCH_HEX_REGEX).nullable().optional(),
}) satisfies ZodType<RecycleItem>;

export const recycleBinSortSchema = zEnum(["deletedAt", "title", "purgeAt"]);

export const recycleBinDeadlineSchema = zEnum(["all", "week"]);

export const recycleBinCriteriaSchema = object({
  /**
   * Active firm id; scopes deleted operational records. Shared masters and
   * color recipes ignore this filter and list across firms.
   */
  company: string().trim().min(1).max(36),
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
