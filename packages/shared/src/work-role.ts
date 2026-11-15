import { z } from "zod";

export const WORK_ROLE_PERMISSION_CATALOG = [
  "stock.view",
  "receipts.manage",
  "job_work.manage",
  "job_work.settle",
  "masters.manage",
  "history.restore",
] as const;

export const workPermissionSchema = z.enum(WORK_ROLE_PERMISSION_CATALOG);
export type WorkPermission = z.infer<typeof workPermissionSchema>;

export function normalizeWorkRoleName(name: string): string {
  return name.normalize("NFKC").trim();
}

/** Store one locale-independent comparison key for the unique DB index. */
export function workRoleNameKey(name: string): string {
  return normalizeWorkRoleName(name).toLowerCase();
}

const workRoleNameInputSchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .transform(normalizeWorkRoleName)
  .pipe(z.string().min(1).max(60));

const inputPermissionsSchema = z
  .array(workPermissionSchema)
  .max(100)
  .transform((permissions) => {
    const selected = new Set(permissions);
    return WORK_ROLE_PERMISSION_CATALOG.filter((permission) =>
      selected.has(permission),
    );
  });

const workRoleInputFieldsSchema = z
  .object({
    name: workRoleNameInputSchema,
    permissions: inputPermissionsSchema,
    allWorkPermissions: z.boolean(),
  })
  .strict();

function canonicalInput(input: z.infer<typeof workRoleInputFieldsSchema>) {
  return {
    ...input,
    permissions: input.allWorkPermissions
      ? [...WORK_ROLE_PERMISSION_CATALOG]
      : input.permissions,
  };
}

export const workRoleInputSchema =
  workRoleInputFieldsSchema.transform(canonicalInput);
export type WorkRoleInput = z.infer<typeof workRoleInputSchema>;

const workRoleVersionSchema = z.number().int().min(1).max(2_147_483_647);

export const workRoleUpdateInputSchema = workRoleInputFieldsSchema
  .extend({ version: workRoleVersionSchema })
  .strict()
  .transform(({ version, ...input }) => ({
    ...canonicalInput(input),
    version,
  }));
export type WorkRoleUpdateInput = z.infer<typeof workRoleUpdateInputSchema>;

const storedPermissionsSchema = z
  .array(workPermissionSchema)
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

const actorReferenceSchema = z.string().refine((reference) => {
  if (z.string().uuid().safeParse(reference).success) return true;
  if (!reference.startsWith("telegram:")) return false;
  const telegramId = reference.slice("telegram:".length);
  if (!/^[1-9]\d{0,15}$/.test(telegramId)) return false;
  const numericId = Number(telegramId);
  return Number.isSafeInteger(numericId) && numericId > 0;
});

export const workRoleSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(60),
    permissions: storedPermissionsSchema,
    allWorkPermissions: z.boolean(),
    version: workRoleVersionSchema,
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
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

export type WorkRole = z.infer<typeof workRoleSchema>;

/** The work access returned to a signed-in person; owner administration is separate. */
export const workRoleAccessSchema = z
  .object({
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
export type WorkRoleAccess = z.infer<typeof workRoleAccessSchema>;

export function canWork(
  person: { role: string; workRole: WorkRoleAccess | null } | null | undefined,
  permission: WorkPermission,
): boolean {
  return (
    person?.role === "super_admin" ||
    (person?.role === "staff" &&
      !!person.workRole &&
      person.workRole.permissions.includes(permission))
  );
}
