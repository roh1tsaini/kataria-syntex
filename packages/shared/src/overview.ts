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
import { orderRecordSchema } from "./orders";
import {
  challanRecordSchema,
  jobWorkSendRecordSchema,
  packingRecordSchema,
} from "./packing-challan";

export const OVERVIEW_INITIAL_BATCH = 20;
export const OVERVIEW_LANE_BATCH = 50;

export const overviewLaneSchema = zEnum([
  "orders",
  "job_work",
  "packing",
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
    lane: literal("packing"),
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
  jobWorkOverdueCount: number().int().nonnegative().nullable(),
  packingCount: number().int().nonnegative().nullable(),
  packingBoxesCount: number().int().nonnegative().nullable(),
  packingNetKg: number().nonnegative().nullable(),
  packingAvailableBoxesCount: number().int().nonnegative().nullable(),
  packingAvailableNetKg: number().nonnegative().nullable(),
  challansCount: number().int().nonnegative().nullable(),
  challansNetKg: number().nonnegative().nullable(),
});

export const overviewOrdersSliceSchema = strictObject({
  items: array(orderRecordSchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewJobWorkSliceSchema = strictObject({
  records: array(jobWorkSendRecordSchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewPackingSliceSchema = strictObject({
  records: array(packingRecordSchema),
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
    packing: boolean(),
    challans: boolean(),
  }),
  summary: overviewSummarySchema,
  orders: overviewOrdersSliceSchema.nullable(),
  job_work: overviewJobWorkSliceSchema.nullable(),
  packing: overviewPackingSliceSchema.nullable(),
  challans: overviewChallansSliceSchema.nullable(),
});
export type OverviewResponse = ZodOutput<typeof overviewResponseSchema>;

export const overviewLanePageSchema = strictObject({
  lane: overviewLaneSchema,
  count: number().int().nonnegative(),
  orders: overviewOrdersSliceSchema.optional(),
  job_work: overviewJobWorkSliceSchema.optional(),
  packing: overviewPackingSliceSchema.optional(),
  challans: overviewChallansSliceSchema.optional(),
});
export type OverviewLanePage = ZodOutput<typeof overviewLanePageSchema>;
