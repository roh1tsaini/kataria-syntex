import { z } from "zod";
import type { RawEntry } from "./business";

const identifier = z.string().trim().min(1).max(64);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const weight = z
  .number()
  .min(0.001)
  .max(100_000_000)
  .transform((value) => Math.round(value * 1000) / 1000);

/** Receipt writes and local fixtures share the API's calendar and stock precision. */
export const rawEntryInputSchema = z.object({
  date: z.iso.date(),
  supplierId: identifier,
  ownerId: identifier,
  lotNo: text(40),
  netKg: weight,
  grossKg: weight.nullish().transform((value) => value ?? null),
  denier: text(60),
  challanNo: text(60),
});

export const rawEntryCreateSchema = rawEntryInputSchema.extend({
  companyId: identifier,
});
export type RawEntryInput = z.infer<typeof rawEntryInputSchema>;

/** One stored raw receipt, exactly as the create route and receipt lookup return it. */
export const rawEntrySchema = z.object({
  id: z.string().min(1).max(64),
  date: z.iso.date(),
  supplierId: z.string().min(1).max(64),
  supplierName: z.string().min(1).max(200),
  ownerId: z.string().min(1).max(64),
  ownerType: z.enum(["company", "party"]),
  ownerName: z.string().min(1).max(200),
  lotNo: z.string().max(40).nullable(),
  netKg: z.number().min(0.001).max(100_000_000),
  grossKg: z.number().min(0.001).max(100_000_000).nullable(),
  denier: z.string().max(60).nullable(),
  challanNo: z.string().max(60).nullable(),
  createdAt: z.string().max(24),
}) satisfies z.ZodType<RawEntry>;

/** The body of a successful raw-material create and its stored receipt result. */
export const rawEntrySaveResultSchema = z.object({
  entry: rawEntrySchema,
}) satisfies z.ZodType<{ entry: RawEntry }>;

/** Receipt scope for raw-material create; another scope is not proof for this save. */
export const RAW_CREATE_OPERATION_SCOPE = "raw-material.create";

/**
 * Receipt lookup answer. `unknown` covers a missing, pending or other-scope
 * receipt and is not proof that a write failed.
 */
export const rawCreateOperationLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unknown") }),
  z.object({
    status: z.literal("committed"),
    scope: z.literal(RAW_CREATE_OPERATION_SCOPE),
    createdAt: z.string().min(1).max(64),
    result: rawEntrySaveResultSchema,
  }),
]);
export type RawCreateOperationLookup = z.infer<
  typeof rawCreateOperationLookupSchema
>;
