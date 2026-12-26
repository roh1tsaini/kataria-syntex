import {
  array,
  boolean,
  discriminatedUnion,
  iso,
  literal,
  number,
  object,
  strictObject,
  string,
  enum as zEnum,
} from "zod";
import type { output as ZodOutput } from "zod";
import { challanRecordSchema } from "./challan";
import { orderRowItemSchema } from "./job-work-flow";

export const OVERVIEW_INITIAL_BATCH = 20;
export const OVERVIEW_LANE_BATCH = 50;

export const overviewLaneSchema = zEnum([
  "orders",
  "job_work",
  "ready",
  "challans",
]);
export type OverviewLane = ZodOutput<typeof overviewLaneSchema>;

const idSchema = string().trim().min(1).max(36);

export const overviewCriteriaSchema = object({
  company: idSchema,
  q: string().trim().max(1000).optional(),
  lane: overviewLaneSchema.optional(),
});
export type OverviewCriteria = ZodOutput<typeof overviewCriteriaSchema>;

export const overviewCursorSchema = discriminatedUnion("lane", [
  strictObject({
    scope: string().length(43),
    lane: literal("orders"),
    date: iso.date(),
    id: idSchema,
    edge: zEnum(["next", "prev"]).optional(),
  }),
  strictObject({
    scope: string().length(43),
    lane: literal("job_work"),
    date: iso.date(),
    id: idSchema,
    edge: zEnum(["next", "prev"]).optional(),
  }),
  strictObject({
    scope: string().length(43),
    lane: literal("ready"),
    date: iso.date(),
    id: idSchema,
    edge: zEnum(["next", "prev"]).optional(),
  }),
  strictObject({
    scope: string().length(43),
    lane: literal("challans"),
    date: iso.date(),
    id: idSchema,
    edge: zEnum(["next", "prev"]).optional(),
  }),
]);
export type OverviewCursor = ZodOutput<typeof overviewCursorSchema>;

export const overviewSummarySchema = strictObject({
  ordersCount: number().int().nonnegative().nullable(),
  jobWorkCount: number().int().nonnegative().nullable(),
  jobWorkPendingKg: number().nonnegative().nullable(),
  readyCount: number().int().nonnegative().nullable(),
  challansCount: number().int().nonnegative().nullable(),
  challansNetKg: number().nonnegative().nullable(),
});

export const overviewOrderRowsSliceSchema = strictObject({
  items: array(orderRowItemSchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewChallansSliceSchema = strictObject({
  records: array(challanRecordSchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});

export const overviewResponseSchema = strictObject({
  allowed: strictObject({
    orders: boolean(),
    job_work: boolean(),
    ready: boolean(),
    challans: boolean(),
  }),
  summary: overviewSummarySchema,
  orders: overviewOrderRowsSliceSchema.nullable(),
  job_work: overviewOrderRowsSliceSchema.nullable(),
  ready: overviewOrderRowsSliceSchema.nullable(),
  challans: overviewChallansSliceSchema.nullable(),
});
export type OverviewResponse = ZodOutput<typeof overviewResponseSchema>;

export const overviewLanePageSchema = strictObject({
  lane: overviewLaneSchema,
  count: number().int().nonnegative(),
  orders: overviewOrderRowsSliceSchema.optional(),
  job_work: overviewOrderRowsSliceSchema.optional(),
  ready: overviewOrderRowsSliceSchema.optional(),
  challans: overviewChallansSliceSchema.optional(),
});
export type OverviewLanePage = ZodOutput<typeof overviewLanePageSchema>;
