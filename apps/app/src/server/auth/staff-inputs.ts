import { NEVER, ZodError, enum as zEnum, object, string } from "zod";
import { normalizeEmail } from "../lib/identifier";
import { normalizePhone } from "../lib/phone";
import { AuthFlowError } from "./errors";

const invalidIdentifier = {
  code: "custom" as const,
  message: "invalid_identifier",
};

export const userIdSchema = string()
  .uuid()
  .transform((value) => value.toLowerCase());

const name = string().trim().min(1).max(100);
const phone = string()
  .trim()
  .min(10)
  .max(24)
  .regex(/^[+()\d\s.-]+$/)
  .transform((value, ctx) => {
    const normalized = normalizePhone(value);
    if (!normalized) {
      ctx.addIssue(invalidIdentifier);
      return NEVER;
    }
    return normalized;
  });
const email = string()
  .trim()
  .max(200)
  .email()
  .transform((value, ctx) => {
    const normalized = normalizeEmail(value);
    if (!normalized) {
      ctx.addIssue(invalidIdentifier);
      return NEVER;
    }
    return normalized;
  })
  .nullable()
  .optional();
const status = zEnum(["active", "disabled"]);

export type UserCreateInput = {
  name: string;
  phone: string;
  email?: string | null;
};

export type UserUpdateInput = {
  name?: string;
  phone?: string;
  email?: string | null;
  status?: "active" | "disabled";
};

export const userCreateInputSchema = object({
  name,
  phone,
  email,
}).strict();

export const userUpdateInputSchema = object({
  name: name.optional(),
  phone: phone.optional(),
  email,
  status: status.optional(),
})
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined));

export const userCursorSchema = object({
  cursor: userIdSchema.optional(),
}).strict();

function inputError(error: ZodError): AuthFlowError {
  const identifier = error.issues.some(
    (issue) => issue.message === invalidIdentifier.message,
  );
  return new AuthFlowError(
    identifier ? "invalid_identifier" : "invalid_request",
  );
}

export function requireUserId(value: unknown): string {
  const parsed = userIdSchema.safeParse(value);
  if (!parsed.success) throw inputError(parsed.error);
  return parsed.data;
}

export function requireUserCreateInput(value: unknown): UserCreateInput {
  const parsed = userCreateInputSchema.safeParse(value);
  if (!parsed.success) throw inputError(parsed.error);
  const data = parsed.data;
  const input: UserCreateInput = {
    name: data.name,
    phone: data.phone,
  };
  if (data.email !== undefined) input.email = data.email;
  return input;
}

export function requireUserUpdateInput(value: unknown): UserUpdateInput {
  const parsed = userUpdateInputSchema.safeParse(value);
  if (!parsed.success) throw inputError(parsed.error);
  const data = parsed.data;
  const input: UserUpdateInput = {};
  if (data.name !== undefined) input.name = data.name;
  if (data.phone !== undefined) input.phone = data.phone;
  if (data.email !== undefined) input.email = data.email;
  if (data.status !== undefined) input.status = data.status;
  return input;
}
