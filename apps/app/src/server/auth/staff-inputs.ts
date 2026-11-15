import { z } from "zod";
import type {
  CreateStaffInput,
  UpdateStaffInput,
} from "@kataria-syntex/shared";
import { normalizeEmail, normalizeUsername } from "../lib/identifier";
import { normalizePhone } from "../lib/phone";
import { AuthFlowError } from "./errors";

const invalidIdentifier = {
  code: "custom" as const,
  message: "invalid_identifier",
};

export const staffIdSchema = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());

const name = z.string().trim().min(1).max(60);
const username = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .regex(/^[A-Za-z][A-Za-z0-9._-]*$/)
  .transform((value, ctx) => {
    const normalized = normalizeUsername(value);
    if (!normalized) {
      ctx.addIssue(invalidIdentifier);
      return z.NEVER;
    }
    return normalized;
  });
const phone = z
  .string()
  .trim()
  .min(10)
  .max(24)
  .regex(/^[+()\d\s.-]+$/)
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue(invalidIdentifier);
      return z.NEVER;
    }
    return normalized;
  });
const email = z
  .string()
  .trim()
  .max(200)
  .email()
  .transform((value, ctx) => {
    const normalized = normalizeEmail(value);
    if (!normalized) {
      ctx.addIssue(invalidIdentifier);
      return z.NEVER;
    }
    return normalized;
  })
  .nullable()
  .optional();
const workRoleId = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const status = z.enum(["active", "disabled"]);

export const staffCreateInputSchema = z
  .object({ name, username, phone, email, workRoleId })
  .strict();

export const staffUpdateInputSchema = z
  .object({
    name: name.optional(),
    username: username.optional(),
    phone: phone.optional(),
    email,
    workRoleId: workRoleId.optional(),
    status: status.optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined));

export const staffCursorSchema = z
  .object({ cursor: staffIdSchema.optional() })
  .strict();

function inputError(error: z.ZodError): AuthFlowError {
  const identifier = error.issues.some(
    (issue) => issue.message === invalidIdentifier.message,
  );
  return new AuthFlowError(
    identifier ? "invalid_identifier" : "invalid_request",
  );
}

export function requireStaffId(value: unknown): string {
  const parsed = staffIdSchema.safeParse(value);
  if (!parsed.success) throw inputError(parsed.error);
  return parsed.data;
}

export function requireStaffCreateInput(value: unknown): CreateStaffInput {
  const parsed = staffCreateInputSchema.safeParse(value);
  if (!parsed.success) throw inputError(parsed.error);
  const data = parsed.data;
  const input: CreateStaffInput = {
    name: data.name,
    username: data.username,
    phone: data.phone,
    workRoleId: data.workRoleId,
  };
  if (data.email !== undefined) input.email = data.email;
  return input;
}

export function requireStaffUpdateInput(value: unknown): UpdateStaffInput {
  const parsed = staffUpdateInputSchema.safeParse(value);
  if (!parsed.success) throw inputError(parsed.error);
  const data = parsed.data;
  const input: UpdateStaffInput = {};
  if (data.name !== undefined) input.name = data.name;
  if (data.username !== undefined) input.username = data.username;
  if (data.phone !== undefined) input.phone = data.phone;
  if (data.email !== undefined) input.email = data.email;
  if (data.workRoleId !== undefined) input.workRoleId = data.workRoleId;
  if (data.status !== undefined) input.status = data.status;
  return input;
}
