import { z } from "zod";
import { roundJobKg } from "./job-work-core";

const id = z.string().trim().min(1).max(36);
const kg = z.number().finite().min(0.001).max(100_000_000);
const nonNegativeKg = z.number().finite().min(0).max(100_000_000);
const positiveInt = z.number().int().safe().positive();
const text = (max: number) =>
  z
    .string()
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

export const colourProgramDeliverySchema = z.object({
  id: z.uuid().toLowerCase(),
  date: z.iso.date(),
  kg,
  challanNo: text(60),
  notes: text(500),
  byName: z.string(),
  createdAt: z.string(),
});
export type ColourProgramDelivery = z.output<
  typeof colourProgramDeliverySchema
>;

export const colourProgramEntrySchema = z.object({
  id: z.uuid().toLowerCase(),
  companyId: id,
  date: z.iso.date(),
  sendId: id.nullable(),
  sendNumber: z.string().nullable(),
  sendRowId: id.nullable(),
  workerId: id.nullable(),
  workerName: z.string().nullable(),
  denier: z.string().trim().max(60).nullable(),
  colorId: id.nullable(),
  colorCode: z.string().nullable(),
  colorName: z.string().nullable(),
  deliveryPartyId: id.nullable(),
  deliveryPartyName: z.string().nullable(),
  brokerId: id.nullable(),
  brokerName: z.string().nullable(),
  plannedKg: kg,
  deliveredKg: nonNegativeKg,
  pendingKg: z.number().finite(),
  status: z.enum(["pending", "partial", "delivered"]),
  notes: text(500),
  deliveries: z.array(colourProgramDeliverySchema),
  revision: positiveInt,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ColourProgramEntry = z.output<typeof colourProgramEntrySchema>;

export const colourProgramCreateSchema = z.object({
  id: z.uuid().toLowerCase(),
  companyId: id,
  date: z.iso.date(),
  workerId: id.nullable().default(null),
  denier: text(60).default(null),
  colorId: id.nullable().default(null),
  deliveryPartyId: id.nullable().default(null),
  brokerId: id.nullable().default(null),
  plannedKg: kg,
  notes: text(500).default(null),
});
export type ColourProgramCreateInput = z.input<
  typeof colourProgramCreateSchema
>;

export const colourProgramDeliveryCreateSchema = z.object({
  id: z.uuid().toLowerCase(),
  companyId: id,
  entryId: z.uuid().toLowerCase(),
  date: z.iso.date(),
  kg,
  challanNo: text(60).default(null),
  notes: text(500).default(null),
});
export type ColourProgramDeliveryCreateInput = z.input<
  typeof colourProgramDeliveryCreateSchema
>;

/**
 * The editable facts of one entry. `revision` is the entry version the page
 * loaded, so a save never overwrites a newer change, the same check orders use.
 */
export const colourProgramUpdateSchema = z.object({
  id: z.uuid().toLowerCase(),
  companyId: id,
  revision: positiveInt,
  date: z.iso.date(),
  workerId: id.nullable().default(null),
  denier: text(60).default(null),
  colorId: id.nullable().default(null),
  deliveryPartyId: id.nullable().default(null),
  brokerId: id.nullable().default(null),
  plannedKg: kg,
  notes: text(500).default(null),
});
export type ColourProgramUpdateInput = z.output<
  typeof colourProgramUpdateSchema
>;

export const colourProgramQuerySchema = z.object({
  company: id,
  q: z.string().trim().max(200).optional(),
  status: z.enum(["all", "pending", "delivered"]).default("all"),
  workerId: id.optional(),
  deliveryPartyId: id.optional(),
  brokerId: id.optional(),
});
export type ColourProgramQuery = z.output<typeof colourProgramQuerySchema>;

export const colourProgramSummarySchema = z.object({
  plannedKg: nonNegativeKg,
  deliveredKg: nonNegativeKg,
  pendingKg: z.number().finite(),
  pendingCount: z.number().int().nonnegative(),
  deliveredCount: z.number().int().nonnegative(),
});

export const colourProgramListResponseSchema = z.object({
  items: z.array(colourProgramEntrySchema),
  summary: colourProgramSummarySchema,
});
export type ColourProgramListResponse = z.output<
  typeof colourProgramListResponseSchema
>;

/**
 * The entry facts saved in Change history. Only editable fields are kept, and
 * names resolve from the ids at read time so renamed parties stay current.
 */
export const colourProgramSnapshotSchema = z.object({
  date: z.iso.date(),
  workerId: id.nullable(),
  denier: z.string().trim().max(60).nullable(),
  colorId: id.nullable(),
  deliveryPartyId: id.nullable(),
  brokerId: id.nullable(),
  plannedKg: kg,
  notes: z.string().trim().max(500).nullable(),
});
export type ColourProgramSnapshot = z.output<
  typeof colourProgramSnapshotSchema
>;

/** One saved version with the party and shade names resolved for display. */
export const colourProgramHistorySnapshotSchema = z.strictObject({
  date: z.iso.date(),
  workerId: id.nullable(),
  workerName: z.string().nullable(),
  denier: z.string().nullable(),
  colorId: id.nullable(),
  colorName: z.string().nullable(),
  deliveryPartyId: id.nullable(),
  deliveryPartyName: z.string().nullable(),
  brokerId: id.nullable(),
  brokerName: z.string().nullable(),
  plannedKg: kg,
  notes: z.string().nullable(),
});
export type ColourProgramHistorySnapshot = z.output<
  typeof colourProgramHistorySnapshotSchema
>;

export const colourProgramHistoryVersionSchema = z.strictObject({
  version: z.number().int().positive().safe(),
  kind: z.enum(["create", "edit", "delete"]),
  byName: z.string(),
  at: z.string(),
  data: colourProgramHistorySnapshotSchema,
  before: colourProgramHistorySnapshotSchema.nullable().optional(),
});
export type ColourProgramHistoryVersion = z.output<
  typeof colourProgramHistoryVersionSchema
>;

export const colourProgramHistoryPayloadSchema = z.strictObject({
  versions: z.array(colourProgramHistoryVersionSchema),
});
export type ColourProgramHistoryPayload = z.output<
  typeof colourProgramHistoryPayloadSchema
>;
