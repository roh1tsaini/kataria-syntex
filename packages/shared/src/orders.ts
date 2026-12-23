import {
  array,
  coerce,
  discriminatedUnion,
  iso,
  literal,
  number,
  object,
  record,
  strictObject,
  string,
  union,
  enum as zEnum,
  null as zNull,
} from "zod";
import type { RefinementCtx, ZodType, output as ZodOutput } from "zod";
import { hasAtMostThreeDecimals } from "./weight";

import {
  ORDER_CREATE_OPERATION_SCOPE,
  ORDER_LINKED_RECORD_KINDS,
  ORDER_STATUSES,
  MAX_ORDER_LINES,
  type OrderLinkedRecord,
  type OrderProgress,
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
export const orderLineInputSchema = strictObject({
  id: id.optional(),
  denier: string().trim().min(1).max(60),
  colorId: optionalId,
  jobWorkerId: optionalId,
  targetKg: positiveMeasurementKg.nullable(),
  targetCones: positiveInt.nullable(),
  notes: note(500),
});
export const orderCreateLineInputSchema = orderLineInputSchema.omit({
  id: true,
});
export const orderInputFieldsSchema = strictObject({
  date: iso.date(),
  dueDate: iso
    .date()
    .nullish()
    .transform((value) => value ?? null),
  partyId: id,
  deliveryLocationId: optionalId,
  notes: note(1000),
  lines: array(orderLineInputSchema).min(1).max(MAX_ORDER_LINES),
});
function checkInput(
  value: ZodOutput<typeof orderInputFieldsSchema>,
  ctx: RefinementCtx,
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
export type OrderInput = ZodOutput<typeof orderInputSchema>;
export const orderCreateInputSchema = orderInputFieldsSchema
  .extend({
    companyId: id,
    lines: array(orderCreateLineInputSchema).min(1).max(MAX_ORDER_LINES),
  })
  .superRefine((value, ctx) => {
    if (value.dueDate !== null && value.dueDate < value.date)
      ctx.addIssue({
        code: "custom",
        path: ["dueDate"],
        message: "Delivery date cannot be earlier than the order date.",
      });
  });
export type OrderCreateInput = ZodOutput<typeof orderCreateInputSchema>;
export const orderUpdateInputSchema = orderInputFieldsSchema
  .extend({ revision: positiveInt })
  .superRefine(checkInput);
export type OrderUpdateInput = ZodOutput<typeof orderUpdateInputSchema>;
export const orderStatusActionSchema = discriminatedUnion("target", [
  strictObject({
    target: literal("order"),
    status: orderStatusSchema,
    reason: note(1000),
    revision: positiveInt,
    cancelScope: zEnum(["remaining", "all"]).optional(),
  }),
  strictObject({
    target: literal("line"),
    lineId: id,
    status: orderStatusSchema,
    reason: note(1000),
    revision: positiveInt,
  }),
]);
export type OrderStatusAction = ZodOutput<typeof orderStatusActionSchema>;
export const orderDeleteInputSchema = strictObject({ revision: positiveInt });
const nullableString = string().nullable();
export const orderLineRecordSchema = strictObject({
  id,
  position: number().int().nonnegative(),
  denier: string(),
  colorId: nullableString,
  colorName: nullableString,
  jobWorkerId: nullableString.default(null),
  jobWorkerName: nullableString.default(null),
  targetKg: positiveMeasurementKg.nullable(),
  targetCones: positiveInt.nullable(),
  notes: nullableString,
  status: orderStatusSchema,
  statusReason: nullableString,
  statusChangedAt: nullableString,
});
export const orderProgressSchema = strictObject({
  orderedKg: number().nonnegative(),
  orderedCones: number().int().nonnegative(),
  sentKg: number().nonnegative(),
  sentCones: number().int().nonnegative(),
  receivedKg: number().nonnegative(),
  receivedCones: number().int().nonnegative(),
  packedKg: number().nonnegative(),
  packedCones: number().int().nonnegative(),
  dispatchedKg: number().nonnegative(),
  dispatchedCones: number().int().nonnegative(),
}) satisfies ZodType<OrderProgress>;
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
  number: number().int().positive(),
  date: iso.date(),
  dueDate: iso.date().nullable(),
  partyId: id,
  partyName: string(),
  deliveryLocationId: nullableString,
  deliveryLocationName: nullableString,
  deliveryLocationAddress: nullableString,
  notes: nullableString,
  status: orderStatusSchema,
  statusReason: nullableString,
  statusChangedAt: nullableString,
  revision: positiveInt,
  lines: array(orderLineRecordSchema).max(MAX_ORDER_LINES),
  progress: orderProgressSchema.optional(),
  createdAt: string(),
  updatedAt: string(),
});
export type OrderRecord = ZodOutput<typeof orderRecordSchema>;
export const orderSummarySchema = strictObject({
  totalMatching: number().int().nonnegative(),
  openCount: number().int().nonnegative(),
  inProgressCount: number().int().nonnegative(),
  completedCount: number().int().nonnegative(),
  cancelledCount: number().int().nonnegative(),
});
export const orderSortKeySchema = zEnum(["date", "due", "party", "number"]);
export type OrderSortKey = ZodOutput<typeof orderSortKeySchema>;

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
export const orderOptionFirstLineSchema = strictObject({
  denier: string(),
  colorId: nullableString,
});
export const orderOptionSchema = strictObject({
  id,
  number: number().int().positive(),
  partyId: id,
  partyName: string(),
  firstLine: orderOptionFirstLineSchema.nullable(),
});
export type OrderOption = ZodOutput<typeof orderOptionSchema>;
export const orderOptionsPageSchema = strictObject({
  orders: array(orderOptionSchema),
  nextCursor: orderCursorSchema.nullable(),
  prevCursor: orderCursorSchema.nullable().optional(),
});
export type OrderOptionsPage = ZodOutput<typeof orderOptionsPageSchema>;
export const orderPageSchema = strictObject({
  orders: array(orderRecordSchema),
  nextCursor: orderCursorSchema.nullable(),
  prevCursor: orderCursorSchema.nullable().optional(),
  summary: orderSummarySchema,
});
export type OrderPage = ZodOutput<typeof orderPageSchema>;
export const orderEnvelopeSchema = strictObject({
  order: orderRecordSchema,
  linkedRecords: array(orderLinkedRecordSchema).max(500).optional(),
});
export type OrderEnvelope = ZodOutput<typeof orderEnvelopeSchema>;
export const orderSaveResultSchema = orderEnvelopeSchema;
export type OrderSaveResult = OrderEnvelope;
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
  orderNumber: number().int().positive(),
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
export const orderSnapshotSchema = orderRecordSchema;
export const orderHistoryVersionSchema = strictObject({
  version: positiveInt,
  kind: zEnum(["create", "edit", "delete", "restore"]),
  byName: string(),
  at: string(),
  data: orderSnapshotSchema,
  before: orderSnapshotSchema.nullable().optional(),
});
export type OrderHistoryVersion = ZodOutput<typeof orderHistoryVersionSchema>;
export const orderHistoryPayloadSchema = strictObject({
  versions: array(orderHistoryVersionSchema),
  partyNames: record(string(), string()),
  colorNames: record(string(), string()),
  locationNames: record(string(), string()),
});
export type OrderHistoryPayload = ZodOutput<typeof orderHistoryPayloadSchema>;
