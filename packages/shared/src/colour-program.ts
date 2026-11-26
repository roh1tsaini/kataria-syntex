import { z } from "zod";
import { roundJobKg } from "./job-work-core";

const id = z.string().trim().min(1).max(36);
const kg = z.number().finite().min(0.001).max(100_000_000);
const nonNegativeKg = z.number().finite().min(0).max(100_000_000);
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
