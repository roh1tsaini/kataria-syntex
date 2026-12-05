import {
  array,
  iso,
  number,
  object,
  string,
  union,
  enum as zEnum,
  null as zNull,
} from "zod";
import type { output as ZodOutput } from "zod";
import { rawEntrySchema } from "./raw-material";
import { rawStockSummarySchema } from "./raw-stock";
import { rawStockRegisterSchema } from "./raw-stock-operation";

export const registerDirectionSchema = zEnum(["asc", "desc"]);
export const registerCursorEdgeSchema = zEnum(["next", "prev"]);
export const masterRegisterCriteriaSchema = object({
  q: string().trim().max(1000).optional(),
  direction: registerDirectionSchema.default("asc"),
});
export const masterRegisterCursorSchema = object({
  scope: string().length(43),
  id: string().min(1).max(64),
  name: string().max(120),
  edge: registerCursorEdgeSchema.optional(),
});
export type MasterRegisterCriteria = ZodOutput<
  typeof masterRegisterCriteriaSchema
>;
export type MasterRegisterCursor = ZodOutput<typeof masterRegisterCursorSchema>;
export const rawRegisterCriteriaSchema = object({
  company: string().trim().min(1).max(64),
  q: string().trim().max(1000).optional(),
  supplier: string().trim().min(1).max(64).optional(),
  owner: string().trim().min(1).max(64).optional(),
  denier: string().trim().min(1).max(100).optional(),
  first: iso.date().optional(),
  last: iso.date().optional(),
  sort: zEnum(["date", "lotNo", "netKg", "ownerName", "supplierName"]).default(
    "date",
  ),
  direction: registerDirectionSchema.default("desc"),
});
export const registerCursorSchema = object({
  scope: string().length(43),
  id: string().min(1).max(64),
  date: iso.date(),
  createdAt: string().min(1).max(30),
  value: union([string().max(1000), number(), zNull()]),
  edge: registerCursorEdgeSchema.optional(),
});
export type RegisterCursor = ZodOutput<typeof registerCursorSchema>;
export type RawRegisterCriteria = ZodOutput<typeof rawRegisterCriteriaSchema>;

export const rawRegisterSummarySchema = object({
  count: number().int().nonnegative(),
  total: number().int().nonnegative(),
  knownKg: number().nonnegative(),
  unweighedCount: number().int().nonnegative(),
  supplierCount: number().int().nonnegative(),
});
export const rawRegisterFacetsSchema = object({
  suppliers: array(object({ id: string(), name: string() })),
  owners: array(object({ id: string(), name: string() })),
  deniers: array(string()),
});
export const rawRegisterPageSchema = rawStockRegisterSchema.safeExtend({
  summary: rawRegisterSummarySchema,
  facets: rawRegisterFacetsSchema.optional(),
  nextCursor: registerCursorSchema.nullable(),
  prevCursor: registerCursorSchema.nullable().optional(),
});
export const rawReceiptDetailSchema = object({
  entry: rawEntrySchema,
  stock: rawStockSummarySchema,
});
