import { array, boolean, object, string, enum as zEnum } from "zod";
import type { infer as ZodInfer } from "zod";

import { MANAGEMENT_ACTIONS } from "./security-admin-core";
export {
  MANAGEMENT_ACTIONS,
  MANAGEMENT_ACTION_LABELS,
} from "./security-admin-core";
export type { ManagementAction } from "./security-admin-core";

export const managementActionSchema = zEnum(MANAGEMENT_ACTIONS);

const uuidSchema = string().uuid();
const canonicalTelegramIdSchema = string()
  .regex(/^[1-9]\d{0,15}$/)
  .refine((value) => Number.isSafeInteger(Number(value)));

export const managementEventSchema = object({
  id: uuidSchema,
  actorSource: zEnum(["session", "telegram"]),
  actorId: string().max(36),
  ownerUserId: uuidSchema,
  action: managementActionSchema,
  subjectId: string().max(36),
  at: string().max(24).datetime({ offset: true }),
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

export type ManagementEvent = ZodInfer<typeof managementEventSchema>;

export const telegramAdministratorSchema = object({
  telegramId: canonicalTelegramIdSchema,
  enabled: boolean(),
  createdAt: string().datetime({ offset: true }),
  updatedAt: string().datetime({ offset: true }),
}).strict();
export const telegramAdminsPageSchema = object({
  admins: array(telegramAdministratorSchema).max(50),
  primaryOwnerId: canonicalTelegramIdSchema,
  nextCursor: canonicalTelegramIdSchema.nullable(),
}).strict();
export type TelegramAdministrator = ZodInfer<
  typeof telegramAdministratorSchema
>;
export const managementEventsPageSchema = object({
  items: array(managementEventSchema).max(50),
  nextCursor: string().max(128).nullable(),
}).strict();
