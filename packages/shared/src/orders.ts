import { z } from "zod";
import { positiveRawMeasurementKg } from "./raw-measurements";

import {
  ORDER_CREATE_OPERATION_SCOPE,
  ORDER_STATUSES,
  ORDER_YARN_TYPES,
  MAX_ORDER_LINES,
} from "./orders-core";
export * from "./orders-core";

export const orderStatusSchema = z.enum(ORDER_STATUSES);
export const orderYarnTypeSchema = z.enum(ORDER_YARN_TYPES);
const id = z.string().trim().min(1).max(36);
const optionalId = id.nullish().transform((value) => value ?? null);
const note = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const positiveInt = z.number().int().safe().positive();
export const orderLineInputSchema = z.strictObject({
  id: id.optional(),
  denier: z.string().trim().min(1).max(60),
  colorId: optionalId,
  targetKg: positiveRawMeasurementKg.nullable(),
  targetCones: positiveInt.nullable(),
  notes: note(500),
});
export const orderCreateLineInputSchema = orderLineInputSchema.omit({
  id: true,
});
export type OrderLineInput = z.output<typeof orderLineInputSchema>;
export const orderInputFieldsSchema = z.strictObject({
  date: z.iso.date(),
  dueDate: z.iso
    .date()
    .nullish()
    .transform((value) => value ?? null),
  partyId: id,
  orderType: orderYarnTypeSchema.nullable().default(null),
  deliveryLocationId: optionalId,
  partyReference: note(60),
  notes: note(1000),
  lines: z.array(orderLineInputSchema).min(1).max(MAX_ORDER_LINES),
});
function checkInput(
  value: z.output<typeof orderInputFieldsSchema>,
  ctx: z.RefinementCtx,
) {
  if (value.dueDate !== null && value.dueDate < value.date)
    ctx.addIssue({
      code: "custom",
      path: ["dueDate"],
      message: "Delivery date cannot be earlier than the order date.",
    });
  const ids = value.lines.flatMap((line) => (line.id ? [line.id] : []));
  if (new Set(ids).size !== ids.length)
    ctx.addIssue({
      code: "custom",
      path: ["lines"],
      message: "Each line reference must be unique.",
    });
}
export const orderInputSchema = orderInputFieldsSchema.superRefine(checkInput);
export type OrderInput = z.output<typeof orderInputSchema>;
export const orderCreateInputSchema = orderInputFieldsSchema
  .extend({
    companyId: id,
    lines: z.array(orderCreateLineInputSchema).min(1).max(MAX_ORDER_LINES),
  })
  .superRefine((value, ctx) => {
    if (value.dueDate !== null && value.dueDate < value.date)
      ctx.addIssue({
        code: "custom",
        path: ["dueDate"],
        message: "Delivery date cannot be earlier than the order date.",
      });
  });
export type OrderCreateInput = z.output<typeof orderCreateInputSchema>;
export const orderUpdateInputSchema = orderInputFieldsSchema
  .extend({ revision: positiveInt })
  .superRefine(checkInput);
export type OrderUpdateInput = z.output<typeof orderUpdateInputSchema>;
export const orderStatusActionSchema = z.discriminatedUnion("target", [
  z.strictObject({
    target: z.literal("order"),
    status: orderStatusSchema,
    reason: note(1000),
    revision: positiveInt,
    cancelScope: z.enum(["remaining", "all"]).optional(),
  }),
  z.strictObject({
    target: z.literal("line"),
    lineId: id,
    status: orderStatusSchema,
    reason: note(1000),
    revision: positiveInt,
  }),
]);
export type OrderStatusAction = z.output<typeof orderStatusActionSchema>;
export const orderDeleteInputSchema = z.strictObject({ revision: positiveInt });
const nullableString = z.string().nullable();
export const orderLineRecordSchema = z.strictObject({
  id,
  position: z.number().int().nonnegative(),
  denier: z.string(),
  colorId: nullableString,
  colorName: nullableString,
  colorCode: nullableString,
  colorPartyId: nullableString,
  colorPartyName: nullableString,
  targetKg: positiveRawMeasurementKg.nullable(),
  targetCones: positiveInt.nullable(),
  notes: nullableString,
  status: orderStatusSchema,
  statusReason: nullableString,
  statusChangedAt: nullableString,
});
export type OrderLineRecord = z.output<typeof orderLineRecordSchema>;
export const orderRecordSchema = z.strictObject({
  id,
  companyId: id,
  number: z.number().int().positive(),
  date: z.iso.date(),
  dueDate: z.iso.date().nullable(),
  partyId: id,
  partyName: z.string(),
  orderType: orderYarnTypeSchema.nullable(),
  deliveryLocationId: nullableString,
  deliveryLocationName: nullableString,
  deliveryLocationAddress: nullableString,
  partyReference: nullableString,
  notes: nullableString,
  status: orderStatusSchema,
  statusReason: nullableString,
  statusChangedAt: nullableString,
  revision: positiveInt,
  lines: z.array(orderLineRecordSchema).max(MAX_ORDER_LINES),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type OrderRecord = z.output<typeof orderRecordSchema>;
export const orderSummarySchema = z.strictObject({
  totalMatching: z.number().int().nonnegative(),
  openCount: z.number().int().nonnegative(),
  inProgressCount: z.number().int().nonnegative(),
  completedCount: z.number().int().nonnegative(),
  cancelledCount: z.number().int().nonnegative(),
});
export type OrderSummary = z.output<typeof orderSummarySchema>;
export const orderSortKeySchema = z.enum(["date", "due", "party", "number"]);
export type OrderSortKey = z.output<typeof orderSortKeySchema>;

/**
 * The cursor value follows the sort key, so one rule reads it for the API and
 * the demo. `null` means the value cannot carry this cursor; `{ value: null }`
 * means the row sorts after every real value.
 */
export function orderRegisterCursorValue(
  sort: OrderSortKey,
  beforeValue: string | undefined,
): { value: string | number | null } | null | undefined {
  if (beforeValue === undefined) return undefined;
  if (sort === "date") return null;
  if (sort === "number") {
    const value = z.coerce
      .number()
      .int()
      .positive()
      .safe()
      .safeParse(beforeValue);
    return value.success ? { value: value.data } : null;
  }
  if (sort === "due") {
    if (beforeValue === "") return { value: null };
    const value = z.iso.date().safeParse(beforeValue);
    return value.success ? { value: value.data } : null;
  }
  const value = z.string().min(1).max(250).safeParse(beforeValue);
  return value.success ? { value: value.data } : null;
}

export const orderRegisterQuerySchema = z
  .object({
    company: id,
    status: orderStatusSchema.optional(),
    party: id.optional(),
    denier: z.string().max(60).optional(),
    q: z.string().trim().max(1000).optional(),
    beforeDate: z.iso.date().optional(),
    beforeId: id.optional(),
    beforeValue: z.string().max(250).optional(),
    edge: z.enum(["next", "prev"]).optional(),
    sort: orderSortKeySchema.default("date"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .refine((query) => {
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
export type OrderRegisterQuery = z.output<typeof orderRegisterQuerySchema>;
export const orderCursorSchema = z.strictObject({
  date: z.iso.date(),
  id,
  value: z.union([z.string().max(250), z.number(), z.null()]).optional(),
  edge: z.enum(["next", "prev"]).optional(),
});
export type OrderCursor = z.output<typeof orderCursorSchema>;
export const orderPageSchema = z.strictObject({
  orders: z.array(orderRecordSchema),
  nextCursor: orderCursorSchema.nullable(),
  prevCursor: orderCursorSchema.nullable().optional(),
  summary: orderSummarySchema,
});
export type OrderPage = z.output<typeof orderPageSchema>;
export const orderEnvelopeSchema = z.strictObject({ order: orderRecordSchema });
export const orderSaveResultSchema = orderEnvelopeSchema;
export type OrderSaveResult = z.output<typeof orderSaveResultSchema>;
export const orderCreateOperationLookupSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("unknown") }),
  z.strictObject({
    status: z.literal("committed"),
    scope: z.literal(ORDER_CREATE_OPERATION_SCOPE),
    createdAt: z.string(),
    result: orderSaveResultSchema,
  }),
]);
export const orderDuplicateMatchSchema = z.strictObject({
  orderId: id,
  orderNumber: z.number().int().positive(),
  date: z.iso.date(),
  denier: z.string(),
  colorId: nullableString,
  colorName: nullableString,
  status: orderStatusSchema,
});
export type OrderDuplicateMatch = z.output<typeof orderDuplicateMatchSchema>;
export const orderDuplicateCheckResponseSchema = z.strictObject({
  matches: z.array(orderDuplicateMatchSchema),
});
export const orderLineSnapshotSchema = orderLineRecordSchema;
export const orderSnapshotSchema = orderRecordSchema;
export type OrderSnapshot = z.output<typeof orderSnapshotSchema>;
export const orderHistoryVersionSchema = z.strictObject({
  version: positiveInt,
  kind: z.enum(["create", "edit", "delete", "restore"]),
  byName: z.string(),
  at: z.string(),
  data: orderSnapshotSchema,
  before: orderSnapshotSchema.nullable().optional(),
});
export type OrderHistoryVersion = z.output<typeof orderHistoryVersionSchema>;
export const orderHistoryPayloadSchema = z.strictObject({
  versions: z.array(orderHistoryVersionSchema),
  partyNames: z.record(z.string(), z.string()),
  colorNames: z.record(z.string(), z.string()),
  locationNames: z.record(z.string(), z.string()),
});
export type OrderHistoryPayload = z.output<typeof orderHistoryPayloadSchema>;
