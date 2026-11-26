import { z } from "zod";
import { rawEntrySchema } from "./raw-material";
import { rawStockSummarySchema } from "./raw-stock";
import { rawStockRegisterSchema } from "./raw-stock-operation";

export const registerDirectionSchema = z.enum(["asc", "desc"]);
export const registerCursorEdgeSchema = z.enum(["next", "prev"]);
export const masterRegisterCriteriaSchema = z.object({
  q: z.string().trim().max(1000).optional(),
  direction: registerDirectionSchema.default("asc"),
});
export const masterRegisterCursorSchema = z.object({
  scope: z.string().length(43),
  id: z.string().min(1).max(64),
  name: z.string().max(120),
  edge: registerCursorEdgeSchema.optional(),
});
export type MasterRegisterCriteria = z.output<
  typeof masterRegisterCriteriaSchema
>;
export type MasterRegisterCursor = z.output<typeof masterRegisterCursorSchema>;
export const rawRegisterCriteriaSchema = z.object({
  company: z.string().trim().min(1).max(64),
  q: z.string().trim().max(1000).optional(),
  supplier: z.string().trim().min(1).max(64).optional(),
  owner: z.string().trim().min(1).max(64).optional(),
  denier: z.string().trim().min(1).max(100).optional(),
  first: z.iso.date().optional(),
  last: z.iso.date().optional(),
  sort: z
    .enum(["date", "lotNo", "netKg", "ownerName", "supplierName"])
    .default("date"),
  direction: registerDirectionSchema.default("desc"),
});
export const registerCursorSchema = z.object({
  scope: z.string().length(43),
  id: z.string().min(1).max(64),
  date: z.iso.date(),
  createdAt: z.string().min(1).max(30),
  value: z.union([z.string().max(1000), z.number(), z.null()]),
  edge: registerCursorEdgeSchema.optional(),
});
export type RegisterCursor = z.output<typeof registerCursorSchema>;
export type RawRegisterCriteria = z.output<typeof rawRegisterCriteriaSchema>;

export const rawRegisterSummarySchema = z.object({
  count: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  knownKg: z.number().nonnegative(),
  unweighedCount: z.number().int().nonnegative(),
  supplierCount: z.number().int().nonnegative(),
});
export const rawRegisterFacetsSchema = z.object({
  suppliers: z.array(z.object({ id: z.string(), name: z.string() })),
  owners: z.array(z.object({ id: z.string(), name: z.string() })),
  deniers: z.array(z.string()),
});
export const rawRegisterPageSchema = rawStockRegisterSchema.safeExtend({
  summary: rawRegisterSummarySchema,
  facets: rawRegisterFacetsSchema.optional(),
  nextCursor: registerCursorSchema.nullable(),
  prevCursor: registerCursorSchema.nullable().optional(),
});
export const rawReceiptDetailSchema = z.object({
  entry: rawEntrySchema,
  stock: rawStockSummarySchema,
});
