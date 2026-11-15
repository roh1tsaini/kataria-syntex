import { z } from "zod";

export const MANAGEMENT_ACTIONS = [
  "staff.create",
  "staff.update",
  "staff.reset",
  "device.revoke",
  "role.create",
  "role.update",
  "admin.add",
  "admin.remove",
] as const;

export const managementActionSchema = z.enum(MANAGEMENT_ACTIONS);
export type ManagementAction = z.infer<typeof managementActionSchema>;

export const MANAGEMENT_ACTION_LABELS = {
  "staff.create": "Staff account created",
  "staff.update": "Staff account updated",
  "staff.reset": "Staff sign-in reset",
  "device.revoke": "Device access revoked",
  "role.create": "Work role created",
  "role.update": "Work role updated",
  "admin.add": "Telegram administrator added",
  "admin.remove": "Telegram administrator removed",
} as const satisfies Record<ManagementAction, string>;

const uuidSchema = z.string().uuid();
const canonicalTelegramIdSchema = z
  .string()
  .regex(/^[1-9]\d{0,15}$/)
  .refine((value) => Number.isSafeInteger(Number(value)));

export const managementEventSchema = z
  .object({
    id: uuidSchema,
    actorSource: z.enum(["session", "telegram"]),
    actorId: z.string().max(36),
    ownerUserId: uuidSchema,
    action: managementActionSchema,
    subjectId: z.string().max(36),
    at: z.string().max(24).datetime({ offset: true }),
  })
  .strict()
  .superRefine((event, context) => {
    if (
      event.actorSource === "session" &&
      !uuidSchema.safeParse(event.actorId).success
    ) {
      context.addIssue({
        code: "custom",
        path: ["actorId"],
        message: "Session actor IDs must be UUIDs.",
      });
    }
    if (
      event.actorSource === "telegram" &&
      !canonicalTelegramIdSchema.safeParse(event.actorId).success
    ) {
      context.addIssue({
        code: "custom",
        path: ["actorId"],
        message: "Telegram actor IDs must be canonical numeric IDs.",
      });
    }

    const telegramAdminAction =
      event.action === "admin.add" || event.action === "admin.remove";
    const validSubject = telegramAdminAction
      ? canonicalTelegramIdSchema.safeParse(event.subjectId).success
      : uuidSchema.safeParse(event.subjectId).success;
    if (!validSubject) {
      context.addIssue({
        code: "custom",
        path: ["subjectId"],
        message: "The event subject ID does not match its action.",
      });
    }
  });

export type ManagementEvent = z.infer<typeof managementEventSchema>;

export const telegramAdministratorSchema = z
  .object({
    telegramId: canonicalTelegramIdSchema,
    enabled: z.boolean(),
    createdAt: z.string().datetime({ offset: true }),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .strict();
export const telegramAdminsPageSchema = z
  .object({
    admins: z.array(telegramAdministratorSchema).max(50),
    primaryOwnerId: canonicalTelegramIdSchema,
    nextCursor: canonicalTelegramIdSchema.nullable(),
  })
  .strict();
export type TelegramAdministrator = z.infer<typeof telegramAdministratorSchema>;
export type TelegramAdminsPage = z.infer<typeof telegramAdminsPageSchema>;
export const managementEventsPageSchema = z
  .object({
    items: z.array(managementEventSchema).max(50),
    nextCursor: z.string().max(128).nullable(),
  })
  .strict();
export type ManagementEventsPage = z.infer<typeof managementEventsPageSchema>;
