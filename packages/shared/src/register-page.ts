import { object, string, enum as zEnum } from "zod";
import type { output as ZodOutput } from "zod";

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
