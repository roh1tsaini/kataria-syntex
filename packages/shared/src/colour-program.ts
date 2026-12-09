import {
  array,
  iso,
  number,
  object,
  strictObject,
  string,
  uuid,
  enum as zEnum,
} from "zod";
import type { input as ZodInput, output as ZodOutput } from "zod";
import { roundJobKg } from "./job-work-core";

const id = string().trim().min(1).max(36);

// Planned and delivered kg stop at whole grams (three decimals), the same
// limit the raw receipt and worker-arrival inputs enforce: a finer value is
// rejected here instead of being silently rounded when the entry is stored.
function hasGramPrecision(value: number): boolean {
  const grams = value * 1000;
  return (
    Math.abs(grams - Math.round(grams)) <=
    Number.EPSILON * Math.max(1, Math.abs(grams)) * 4
  );
}
const kg = number()
  .finite()
  .min(0.001)
  .max(100_000_000)
  .refine(hasGramPrecision, "Use no more than three decimal places.");
const nonNegativeKg = number()
  .finite()
  .min(0)
  .max(100_000_000)
  .refine(hasGramPrecision, "Use no more than three decimal places.");
const positiveInt = number().int().safe().positive();
const text = (max: number) =>
  string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value ? value : null));

/** Positive when planned weight still awaits delivery, negative when over-delivered. */
export function computeColourProgramPendingKg(
  plannedKg: number,
  deliveredKg: number,
): number {
  const plannedGrams = Math.round(plannedKg * 1000);
  const deliveredGrams = Math.round(deliveredKg * 1000);
  return roundJobKg((plannedGrams - deliveredGrams) / 1000);
}

export function colourProgramStatus(
  plannedKg: number,
  deliveredKg: number,
): "pending" | "partial" | "delivered" {
  if (Math.round(deliveredKg * 1000) <= 0) return "pending";
  return computeColourProgramPendingKg(plannedKg, deliveredKg) > 0
    ? "partial"
    : "delivered";
}

export const colourProgramDeliverySchema = object({
  id: uuid().toLowerCase(),
  date: iso.date(),
  kg,
  challanNo: text(60),
  notes: text(500),
  byName: string(),
  createdAt: string(),
});
export type ColourProgramDelivery = ZodOutput<
  typeof colourProgramDeliverySchema
>;

export const colourProgramEntrySchema = object({
  id: uuid().toLowerCase(),
  companyId: id,
  date: iso.date(),
  sendId: id.nullable(),
  sendNumber: string().nullable(),
  sendRowId: id.nullable(),
  workerId: id.nullable(),
  workerName: string().nullable(),
  denier: string().trim().max(60).nullable(),
  colorId: id.nullable(),
  colorCode: string().nullable(),
  colorName: string().nullable(),
  deliveryPartyId: id.nullable(),
  deliveryPartyName: string().nullable(),
  brokerId: id.nullable(),
  brokerName: string().nullable(),
  plannedKg: kg,
  deliveredKg: nonNegativeKg,
  pendingKg: number().finite(),
  status: zEnum(["pending", "partial", "delivered"]),
  notes: text(500),
  deliveries: array(colourProgramDeliverySchema),
  revision: positiveInt,
  createdAt: string(),
  updatedAt: string(),
});
export type ColourProgramEntry = ZodOutput<typeof colourProgramEntrySchema>;

export const colourProgramCreateSchema = object({
  id: uuid().toLowerCase(),
  companyId: id,
  date: iso.date(),
  workerId: id.nullable().default(null),
  denier: text(60).default(null),
  colorId: id.nullable().default(null),
  deliveryPartyId: id.nullable().default(null),
  brokerId: id.nullable().default(null),
  plannedKg: kg,
  notes: text(500).default(null),
});
export type ColourProgramCreateInput = ZodInput<
  typeof colourProgramCreateSchema
>;

export const colourProgramDeliveryCreateSchema = object({
  id: uuid().toLowerCase(),
  companyId: id,
  entryId: uuid().toLowerCase(),
  date: iso.date(),
  kg,
  challanNo: text(60).default(null),
  notes: text(500).default(null),
});
export type ColourProgramDeliveryCreateInput = ZodInput<
  typeof colourProgramDeliveryCreateSchema
>;

/**
 * The editable facts of one entry. `revision` is the entry version the page
 * loaded, so a save never overwrites a newer change, the same check orders use.
 */
export const colourProgramUpdateSchema = object({
  id: uuid().toLowerCase(),
  companyId: id,
  revision: positiveInt,
  date: iso.date(),
  workerId: id.nullable().default(null),
  denier: text(60).default(null),
  colorId: id.nullable().default(null),
  deliveryPartyId: id.nullable().default(null),
  brokerId: id.nullable().default(null),
  plannedKg: kg,
  notes: text(500).default(null),
});
export type ColourProgramUpdateInput = ZodOutput<
  typeof colourProgramUpdateSchema
>;

export const colourProgramQuerySchema = object({
  company: id,
  q: string().trim().max(200).optional(),
  status: zEnum(["all", "pending", "delivered"]).default("all"),
  workerId: id.optional(),
  deliveryPartyId: id.optional(),
  brokerId: id.optional(),
});
export type ColourProgramQuery = ZodOutput<typeof colourProgramQuerySchema>;

export const colourProgramSummarySchema = object({
  plannedKg: nonNegativeKg,
  deliveredKg: nonNegativeKg,
  pendingKg: number().finite(),
  pendingCount: number().int().nonnegative(),
  deliveredCount: number().int().nonnegative(),
});

export const colourProgramListResponseSchema = object({
  items: array(colourProgramEntrySchema),
  // Every entry the company holds, before search and filter narrowing, so
  // the register can show its unfiltered count from the same response.
  total: number().int().nonnegative(),
  summary: colourProgramSummarySchema,
});
export type ColourProgramListResponse = ZodOutput<
  typeof colourProgramListResponseSchema
>;

/**
 * The entry facts saved in Change history. Only editable fields are kept, and
 * names resolve from the ids at read time so renamed parties stay current.
 */
export const colourProgramSnapshotSchema = object({
  date: iso.date(),
  workerId: id.nullable(),
  denier: string().trim().max(60).nullable(),
  colorId: id.nullable(),
  deliveryPartyId: id.nullable(),
  brokerId: id.nullable(),
  plannedKg: kg,
  notes: string().trim().max(500).nullable(),
});
export type ColourProgramSnapshot = ZodOutput<
  typeof colourProgramSnapshotSchema
>;

/** One saved version with the party and shade names resolved for display. */
export const colourProgramHistorySnapshotSchema = strictObject({
  date: iso.date(),
  workerId: id.nullable(),
  workerName: string().nullable(),
  denier: string().nullable(),
  colorId: id.nullable(),
  colorName: string().nullable(),
  deliveryPartyId: id.nullable(),
  deliveryPartyName: string().nullable(),
  brokerId: id.nullable(),
  brokerName: string().nullable(),
  plannedKg: kg,
  notes: string().nullable(),
});
export type ColourProgramHistorySnapshot = ZodOutput<
  typeof colourProgramHistorySnapshotSchema
>;

export const colourProgramHistoryVersionSchema = strictObject({
  version: number().int().positive().safe(),
  kind: zEnum(["create", "edit", "delete"]),
  byName: string(),
  at: string(),
  data: colourProgramHistorySnapshotSchema,
  before: colourProgramHistorySnapshotSchema.nullable().optional(),
});
export type ColourProgramHistoryVersion = ZodOutput<
  typeof colourProgramHistoryVersionSchema
>;

export const colourProgramHistoryPayloadSchema = strictObject({
  versions: array(colourProgramHistoryVersionSchema),
});
export type ColourProgramHistoryPayload = ZodOutput<
  typeof colourProgramHistoryPayloadSchema
>;
