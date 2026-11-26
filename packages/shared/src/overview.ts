import { z } from "zod";
import { jobSendRecordSchema } from "./job-work";
import { orderRecordSchema } from "./orders";
import { rawEntrySchema } from "./raw-material";
import { rawStockSummarySchema } from "./raw-stock";
import { workerArrivalListItemSchema } from "./worker-arrival";
import { workerSendBalanceRecordSchema } from "./worker-send-balance";

export const OVERVIEW_INITIAL_BATCH = 20;
export const OVERVIEW_LANE_BATCH = 50;

export const overviewLaneSchema = z.enum(["orders", "stock", "job", "returns"]);
export type OverviewLane = z.output<typeof overviewLaneSchema>;

const idSchema = z.string().trim().min(1).max(36);

export const overviewCriteriaSchema = z.object({
  company: idSchema,
  q: z.string().trim().max(1000).optional(),
  lane: overviewLaneSchema.optional(),
});
export type OverviewCriteria = z.output<typeof overviewCriteriaSchema>;

export const overviewCursorSchema = z.discriminatedUnion("lane", [
  z.strictObject({
    scope: z.string().length(43),
    lane: z.literal("orders"),
    date: z.iso.date(),
    id: idSchema,
    edge: z.enum(["next", "prev"]).optional(),
  }),
  z.strictObject({
    scope: z.string().length(43),
    lane: z.literal("stock"),
    date: z.iso.date(),
    createdAt: z.string().min(1).max(30),
    id: idSchema,
    edge: z.enum(["next", "prev"]).optional(),
  }),
  z.strictObject({
    scope: z.string().length(43),
    lane: z.literal("job"),
    date: z.iso.date(),
    createdAt: z.string().min(1).max(30),
    id: idSchema,
    edge: z.enum(["next", "prev"]).optional(),
  }),
  z.strictObject({
    scope: z.string().length(43),
    lane: z.literal("returns"),
    date: z.iso.date(),
    id: idSchema,
    edge: z.enum(["next", "prev"]).optional(),
  }),
]);
export type OverviewCursor = z.output<typeof overviewCursorSchema>;

export const overviewRawSummarySchema = z.strictObject({
  total: z.number().int().nonnegative(),
  actionable: z.number().int().nonnegative(),
  knownKg: z.number().nonnegative(),
  unweighedCount: z.number().int().nonnegative(),
  supplierCount: z.number().int().nonnegative(),
});
export type OverviewRawSummary = z.output<typeof overviewRawSummarySchema>;

export const overviewSummarySchema = z.strictObject({
  raw: overviewRawSummarySchema.nullable(),
  ordersCount: z.number().int().nonnegative().nullable(),
  jobCount: z.number().int().nonnegative().nullable(),
  returnsCount: z.number().int().nonnegative().nullable(),
  missingBalances: z.number().int().nonnegative(),
});
export type OverviewSummary = z.output<typeof overviewSummarySchema>;

export const overviewOrdersSliceSchema = z.strictObject({
  items: z.array(orderRecordSchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewRawSliceSchema = z.strictObject({
  entries: z.array(rawEntrySchema),
  stock: z.record(z.string(), rawStockSummarySchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewJobSliceSchema = z.strictObject({
  sends: z.array(jobSendRecordSchema),
  balances: z.record(z.string(), workerSendBalanceRecordSchema),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});
export const overviewReturnsSliceSchema = z.strictObject({
  arrivals: z.array(workerArrivalListItemSchema),
  workerNames: z.record(z.string(), z.string()),
  nextCursor: overviewCursorSchema.nullable(),
  prevCursor: overviewCursorSchema.nullable(),
});

export const overviewResponseSchema = z.strictObject({
  allowed: z.strictObject({
    orders: z.boolean(),
    raw: z.boolean(),
    job: z.boolean(),
  }),
  summary: overviewSummarySchema,
  orders: overviewOrdersSliceSchema.nullable(),
  raw: overviewRawSliceSchema.nullable(),
  job: overviewJobSliceSchema.nullable(),
  returns: overviewReturnsSliceSchema.nullable(),
});
export type OverviewResponse = z.output<typeof overviewResponseSchema>;

export const overviewLanePageSchema = z.strictObject({
  lane: overviewLaneSchema,
  count: z.number().int().nonnegative(),
  orders: overviewOrdersSliceSchema.optional(),
  raw: overviewRawSliceSchema.optional(),
  job: overviewJobSliceSchema.optional(),
  returns: overviewReturnsSliceSchema.optional(),
});
export type OverviewLanePage = z.output<typeof overviewLanePageSchema>;
