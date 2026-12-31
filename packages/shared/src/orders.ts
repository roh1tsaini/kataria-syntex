import {
  array,
  boolean,
  coerce,
  discriminatedUnion,
  iso,
  literal,
  number,
  object,
  strictObject,
  string,
  union,
  enum as zEnum,
  null as zNull,
} from "zod";
import type { RefinementCtx, ZodType, output as ZodOutput } from "zod";
import { hasAtMostThreeDecimals } from "./weight";
import {
  MAX_CHALLAN_START_NUMBER,
  MAX_OPERATION_NUMBER_LENGTH,
  MAX_SERIES_PREFIX_LENGTH,
  MAX_SERIES_SUFFIX_LENGTH,
} from "./challan-core";
import { orderRowProgressSchema, orderRowStageSchema } from "./job-work-flow";

import {
  ORDER_CREATE_OPERATION_SCOPE,
  ORDER_LINKED_RECORD_KINDS,
  ORDER_STATUSES,
  MAX_ORDERS_PER_SAVE,
  type OrderLinkedRecord,
} from "./orders-core";
export * from "./orders-core";

export const orderStatusSchema = zEnum(ORDER_STATUSES);
const id = string().trim().min(1).max(36);
const optionalId = id.nullish().transform((value) => value ?? null);
const note = (max: number) =>
  string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const positiveInt = number().int().safe().positive();
/** A typed target weight: up to three decimals, above zero. */
const positiveMeasurementKg = number()
  .finite()
  .min(0)
  .max(100_000_000)
  .refine(hasAtMostThreeDecimals, "Use no more than three decimal places.")
  .min(0.001);
/** One order is one yarn for one party: a color of a denier, and how much. */
const orderFieldsSchema = strictObject({
  partyId: id,
  deliveryLocationId: optionalId,
  denier: string().trim().min(1).max(60),
  colorId: optionalId,
  jobWorkerId: optionalId,
  targetCones: positiveInt.nullable(),
  targetKg: positiveMeasurementKg.nullable(),
  dueDate: iso
    .date()
    .nullish()
    .transform((value) => value ?? null),
  notes: note(1000),
});
export type OrderFields = ZodOutput<typeof orderFieldsSchema>;
const EARLY_DUE_DATE = "Delivery date cannot be earlier than the order date.";
/** Several orders entered together. Each one gets its own number. */
export const orderCreateInputSchema = strictObject({
  companyId: id,
  date: iso.date(),
  orders: array(orderFieldsSchema).min(1).max(MAX_ORDERS_PER_SAVE),
}).superRefine((value, ctx) => {
  value.orders.forEach((order, index) => {
    if (order.dueDate !== null && order.dueDate < value.date)
      ctx.addIssue({
        code: "custom",
        path: ["orders", index, "dueDate"],
        message: EARLY_DUE_DATE,
      });
  });
});
export type OrderCreateInput = ZodOutput<typeof orderCreateInputSchema>;
export const orderUpdateInputSchema = orderFieldsSchema
  .extend({ date: iso.date(), revision: positiveInt })
  .refine((value) => value.dueDate === null || value.dueDate >= value.date, {
    path: ["dueDate"],
    message: EARLY_DUE_DATE,
  });
export type OrderUpdateInput = ZodOutput<typeof orderUpdateInputSchema>;
export const orderStatusActionSchema = strictObject({
  status: orderStatusSchema,
  reason: note(1000),
  revision: positiveInt,
});
export type OrderStatusAction = ZodOutput<typeof orderStatusActionSchema>;

/** How a firm numbers its orders. Orders already made keep their number. */
export const orderNumberingSchema = strictObject({
  prefix: string().max(MAX_SERIES_PREFIX_LENGTH),
  suffix: string().max(MAX_SERIES_SUFFIX_LENGTH),
  resetOnFinancialYear: boolean(),
  nextNumber: positiveInt,
  nextOrderNo: string().min(1),
});
export type OrderNumbering = ZodOutput<typeof orderNumberingSchema>;
export const orderNumberingSaveSchema = strictObject({
  companyId: id,
  prefix: string().trim().max(MAX_SERIES_PREFIX_LENGTH),
  suffix: string().trim().max(MAX_SERIES_SUFFIX_LENGTH),
  resetOnFinancialYear: boolean(),
  /** Left out when the person did not change it. */
  nextNumber: positiveInt.max(MAX_CHALLAN_START_NUMBER).optional(),
});
export type OrderNumberingSave = ZodOutput<typeof orderNumberingSaveSchema>;
const nullableString = string().nullable();
export const orderLinkedRecordSchema = strictObject({
  kind: zEnum(ORDER_LINKED_RECORD_KINDS),
  id,
  number: string().min(1),
  date: iso.date(),
  partyName: string(),
  netKg: number().nonnegative(),
  cones: number().int().nonnegative().nullable(),
  status: string().nullable(),
}) satisfies ZodType<OrderLinkedRecord>;
export const orderRecordSchema = strictObject({
  id,
  companyId: id,
  /** The number as people read it, fixed when the order was made. */
  orderNo: string().min(1).max(MAX_OPERATION_NUMBER_LENGTH),
  /** The running number behind it, used only to sort. */
  number: positiveInt,
  date: iso.date(),
  dueDate: iso.date().nullable(),
  partyId: id,
  partyName: string(),
  deliveryLocationId: nullableString,
  deliveryLocationAddress: nullableString,
  denier: string(),
  colorId: nullableString,
  colorName: nullableString,
  jobWorkerId: nullableString,
  jobWorkerName: nullableString,
  targetKg: positiveMeasurementKg.nullable(),
  targetCones: positiveInt.nullable(),
  notes: nullableString,
  status: orderStatusSchema,
  statusReason: nullableString,
  statusChangedAt: nullableString,
  /** The delivery challan that completed it, if one did. */
  finishedBy: nullableString,
  revision: positiveInt,
  progress: orderRowProgressSchema.optional(),
  stage: orderRowStageSchema.optional(),
  weightDiffKg: number().finite().nullable().optional(),
  createdAt: string(),
  updatedAt: string(),
});
export type OrderRecord = ZodOutput<typeof orderRecordSchema>;
export const orderSummarySchema = strictObject({
  totalMatching: number().int().nonnegative(),
  openCount: number().int().nonnegative(),
  completedCount: number().int().nonnegative(),
  cancelledCount: number().int().nonnegative(),
});
export const orderSortKeySchema = zEnum(["date", "due", "party", "number"]);
export type OrderSortKey = ZodOutput<typeof orderSortKeySchema>;

/**
 * The cursor value follows the sort key, so one rule reads it for the API and
 * Dev mode. `null` means the value cannot carry this cursor; `{ value: null }`
 * means the row sorts after every real value.
 */
export function orderRegisterCursorValue(
  sort: OrderSortKey,
  beforeValue: string | undefined,
): { value: string | number | null } | null | undefined {
  if (beforeValue === undefined) return undefined;
  if (sort === "date") return null;
  if (sort === "number") {
    const value = coerce
      .number()
      .int()
      .positive()
      .safe()
      .safeParse(beforeValue);
    return value.success ? { value: value.data } : null;
  }
  if (sort === "due") {
    if (beforeValue === "") return { value: null };
    const value = iso.date().safeParse(beforeValue);
    return value.success ? { value: value.data } : null;
  }
  const value = string().min(1).max(250).safeParse(beforeValue);
  return value.success ? { value: value.data } : null;
}

export const orderRegisterQuerySchema = object({
  company: id,
  status: orderStatusSchema.optional(),
  party: id.optional(),
  denier: string().max(60).optional(),
  q: string().trim().max(1000).optional(),
  beforeDate: iso.date().optional(),
  beforeId: id.optional(),
  beforeValue: string().max(250).optional(),
  edge: zEnum(["next", "prev"]).optional(),
  sort: orderSortKeySchema.default("date"),
  direction: zEnum(["asc", "desc"]).default("desc"),
}).refine((query) => {
  if ((query.beforeDate === undefined) !== (query.beforeId === undefined))
    return false;
  if (query.edge !== undefined && query.beforeId === undefined) return false;
  if (query.sort === "date") return query.beforeValue === undefined;
  if (query.beforeId === undefined) return query.beforeValue === undefined;
  return (
    query.beforeValue !== undefined &&
    orderRegisterCursorValue(query.sort, query.beforeValue) !== null
  );
});
export const orderCursorSchema = strictObject({
  date: iso.date(),
  id,
  value: union([string().max(250), number(), zNull()]).optional(),
  edge: zEnum(["next", "prev"]).optional(),
});
export type OrderCursor = ZodOutput<typeof orderCursorSchema>;
export const orderOptionSchema = strictObject({
  id,
  orderNo: string().min(1),
  partyId: id,
  partyName: string(),
  denier: string(),
  colorId: nullableString,
  colorName: nullableString,
});
export type OrderOption = ZodOutput<typeof orderOptionSchema>;
export const orderOptionsPageSchema = strictObject({
  orders: array(orderOptionSchema),
  nextCursor: orderCursorSchema.nullable(),
  prevCursor: orderCursorSchema.nullable(),
});
export type OrderOptionsPage = ZodOutput<typeof orderOptionsPageSchema>;
export const orderPageSchema = strictObject({
  orders: array(orderRecordSchema),
  nextCursor: orderCursorSchema.nullable(),
  prevCursor: orderCursorSchema.nullable(),
  summary: orderSummarySchema,
});
export type OrderPage = ZodOutput<typeof orderPageSchema>;
export const orderEnvelopeSchema = strictObject({
  order: orderRecordSchema,
  linkedRecords: array(orderLinkedRecordSchema).max(500).optional(),
});
export type OrderEnvelope = ZodOutput<typeof orderEnvelopeSchema>;
/** The orders one save made, in the order they were entered. */
export const orderSaveResultSchema = strictObject({
  orders: array(orderRecordSchema).min(1).max(MAX_ORDERS_PER_SAVE),
});
export type OrderSaveResult = ZodOutput<typeof orderSaveResultSchema>;
export const orderCreateOperationLookupSchema = discriminatedUnion("status", [
  strictObject({ status: literal("unknown") }),
  strictObject({
    status: literal("committed"),
    scope: literal(ORDER_CREATE_OPERATION_SCOPE),
    createdAt: string(),
    result: orderSaveResultSchema,
  }),
]);
export const orderDuplicateMatchSchema = strictObject({
  orderId: id,
  orderNo: string().min(1),
  date: iso.date(),
  denier: string(),
  colorId: nullableString,
  colorName: nullableString,
  status: orderStatusSchema,
});
export type OrderDuplicateMatch = ZodOutput<typeof orderDuplicateMatchSchema>;
export const orderDuplicateCheckResponseSchema = strictObject({
  matches: array(orderDuplicateMatchSchema),
});
