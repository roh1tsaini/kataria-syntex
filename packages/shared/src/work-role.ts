import { array, boolean, number, object, string, enum as zEnum } from "zod";
import type { infer as ZodInfer, ZodType } from "zod";

import {
  WORK_ROLE_PERMISSION_CATALOG,
  normalizeWorkRoleName,
  type WorkRoleAccess,
} from "./work-role-core";
export {
  WORK_ROLE_PERMISSION_CATALOG,
  parseWorkRoleAccess,
  workRoleNameKey,
  canWork,
} from "./work-role-core";
export type { WorkPermission, WorkRoleAccess } from "./work-role-core";

const workPermissionSchema = zEnum(WORK_ROLE_PERMISSION_CATALOG);

const workRoleNameInputSchema = string()
  .trim()
  .min(1)
  .max(60)
  .transform(normalizeWorkRoleName)
  .pipe(string().min(1).max(60));

const inputPermissionsSchema = array(workPermissionSchema)
  .max(100)
  .transform((permissions) => {
    const selected = new Set(permissions);
    return WORK_ROLE_PERMISSION_CATALOG.filter((permission) =>
      selected.has(permission),
    );
  });

const workRoleInputFieldsSchema = object({
  name: workRoleNameInputSchema,
  permissions: inputPermissionsSchema,
  allWorkPermissions: boolean(),
}).strict();

function canonicalInput(input: ZodInfer<typeof workRoleInputFieldsSchema>) {
  return {
    ...input,
    permissions: input.allWorkPermissions
      ? [...WORK_ROLE_PERMISSION_CATALOG]
      : input.permissions,
  };
}

export const workRoleInputSchema =
  workRoleInputFieldsSchema.transform(canonicalInput);
export type WorkRoleInput = ZodInfer<typeof workRoleInputSchema>;

const workRoleVersionSchema = number().int().min(1).max(2_147_483_647);

export const workRoleUpdateInputSchema = workRoleInputFieldsSchema
  .extend({ version: workRoleVersionSchema })
  .strict()
  .transform(({ version, ...input }) => ({
    ...canonicalInput(input),
    version,
  }));
export type WorkRoleUpdateInput = ZodInfer<typeof workRoleUpdateInputSchema>;

const storedPermissionsSchema = array(workPermissionSchema)
  .max(WORK_ROLE_PERMISSION_CATALOG.length)
  .refine((permissions) => new Set(permissions).size === permissions.length)
  .refine((permissions) => {
    const ordered = WORK_ROLE_PERMISSION_CATALOG.filter((permission) =>
      permissions.includes(permission),
    );
    return permissions.every(
      (permission, index) => permission === ordered[index],
    );
  }, "Permissions must use catalog order.");

const actorReferenceSchema = string().refine((reference) => {
  if (string().uuid().safeParse(reference).success) return true;
  if (!reference.startsWith("telegram:")) return false;
  const telegramId = reference.slice("telegram:".length);
  if (!/^[1-9]\d{0,15}$/.test(telegramId)) return false;
  const numericId = Number(telegramId);
  return Number.isSafeInteger(numericId) && numericId > 0;
});

export const workRoleSchema = object({
  id: string().uuid(),
  name: string().min(1).max(60),
  permissions: storedPermissionsSchema,
  allWorkPermissions: boolean(),
  version: workRoleVersionSchema,
  createdAt: string().datetime(),
  updatedAt: string().datetime(),
  createdBy: actorReferenceSchema,
  updatedBy: actorReferenceSchema,
})
  .strict()
  .superRefine((role, context) => {
    if (role.name !== normalizeWorkRoleName(role.name)) {
      context.addIssue({
        code: "custom",
        path: ["name"],
        message: "Role names must be normalized.",
      });
    }
    if (
      role.allWorkPermissions &&
      role.permissions.length !== WORK_ROLE_PERMISSION_CATALOG.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["permissions"],
        message: "All work permissions must be stored explicitly.",
      });
    }
  });

export type WorkRole = ZodInfer<typeof workRoleSchema>;

/** The work access returned to a signed-in person; owner administration is separate. */
export const workRoleAccessSchema: ZodType<WorkRoleAccess> = object({
  id: workRoleSchema.shape.id,
  name: workRoleSchema.shape.name,
  permissions: workRoleSchema.shape.permissions,
  allWorkPermissions: workRoleSchema.shape.allWorkPermissions,
  version: workRoleSchema.shape.version,
})
  .strict()
  .superRefine((role, context) => {
    if (
      role.allWorkPermissions &&
      role.permissions.length !== WORK_ROLE_PERMISSION_CATALOG.length
    )
      context.addIssue({
        code: "custom",
        path: ["permissions"],
        message: "All work permissions must be explicit.",
      });
  });
