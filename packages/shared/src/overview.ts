import {
  array,
  boolean,
  discriminatedUnion,
  iso,
  literal,
  number,
  object,
  record,
  strictObject,
  string,
  enum as zEnum,
} from "zod";
import type { output as ZodOutput } from "zod";
import { jobSendRecordSchema } from "./job-work";
import { orderRecordSchema } from "./orders";
import { rawEntrySchema } from "./raw-material";
import { rawStockSummarySchema } from "./raw-stock";
import { workerArrivalListItemSchema } from "./worker-arrival";
import { workerSendBalanceRecordSchema } from "./worker-send-balance";

export const OVERVIEW_INITIAL_BATCH = 20;
export const OVERVIEW_LANE_BATCH = 50;

export const overviewLaneSchema = zEnum(["orders", "stock", "job", "returns"]);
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
    lane: literal("stock"),
    date: iso.date(),
    createdAt: string().min(1).max(30),
    id: idSchema,
    edge: zEnum(["next", "prev"]).optional(),
  }),
  strictObject({
    scope: string().length(43),
    lane: literal("job"),
    date: iso.date(),
    createdAt: string().min(1).max(30),
    id: idSchema,
    edge: zEnum(["next", "prev"]).optional(),
  }),
  strictObject({
    scope: string().length(43),
    lane: literal("returns"),
    date: iso.date(),
    id: idSchema,
    edge: zEnum(["next", "prev"]).optional(),
  }),
]);
export type OverviewCursor = ZodOutput<typeof overviewCursorSchema>;

export const overviewRawSummarySchema = strictObject({
  total: number().int().nonnegative(),
  actionable: number().int().nonnegative(),
  knownKg: number().nonnegative(),
  unweighedCount: number().int().nonnegative(),
  supplierCount: number().int().nonnegative(),
});
export type OverviewRawSummary = ZodOutput<typeof overviewRawSummarySchema>;

export const overviewSummarySchema = strictObject({
  raw: overviewRawSummarySchema.nullable(),
  ordersCount: number().int().nonnegative().nullable(),
  jobCount: number().int().nonnegative().nullable(),
  returnsCount: number().int().nonnegative().nullable(),
  missingBalances: number().int().nonnegative(),
});
export type OverviewSummary = ZodOutput<typeof overviewSummarySchema>;

export const overviewOrdersSliceSchema = strictObject({
  items: array(orderRecordSchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewRawSliceSchema = strictObject({
  entries: array(rawEntrySchema),
  stock: record(string(), rawStockSummarySchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewJobSliceSchema = strictObject({
  sends: array(jobSendRecordSchema),
  balances: record(string(), workerSendBalanceRecordSchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewReturnsSliceSchema = strictObject({
  arrivals: array(workerArrivalListItemSchema),
  workerNames: record(string(), string()),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});

export const overviewResponseSchema = strictObject({
  allowed: strictObject({
    orders: boolean(),
    raw: boolean(),
    job: boolean(),
  }),
  summary: overviewSummarySchema,
  orders: overviewOrdersSliceSchema.nullable(),
  raw: overviewRawSliceSchema.nullable(),
  job: overviewJobSliceSchema.nullable(),
  returns: overviewReturnsSliceSchema.nullable(),
});
export type OverviewResponse = ZodOutput<typeof overviewResponseSchema>;

export const overviewLanePageSchema = strictObject({
  lane: overviewLaneSchema,
  count: number().int().nonnegative(),
  orders: overviewOrdersSliceSchema.optional(),
  raw: overviewRawSliceSchema.optional(),
  job: overviewJobSliceSchema.optional(),
  returns: overviewReturnsSliceSchema.optional(),
});
export type OverviewLanePage = ZodOutput<typeof overviewLanePageSchema>;
