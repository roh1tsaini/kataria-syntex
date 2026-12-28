import {
  boolean,
  email as zEmail,
  enum as zEnum,
  strictObject,
  string,
} from "zod";
import type { output as ZodOutput } from "zod";
import {
  ACCESS_LEVELS,
  type AccessArea,
  type AccessLevel,
  type StaffAccess,
} from "./access";
import type { AuthUser } from "./auth-core";

/*
 * User management contract, shared by the app screen, the API and Telegram.
 *
 * GET    /api/users                          { users: ManagedUser[] }
 * POST   /api/users                          UserInput   -> { user }
 * PUT    /api/users/:id                      UserInput   -> { user }
 * POST   /api/users/:id/block | unblock                  -> { user }
 * POST   /api/users/:id/reset                            -> { ok: true }
 * POST   /api/users/:id/code                             -> IssuedCode
 * GET    /api/users/:id/devices                          -> { devices: ManagedDevice[] }
 * DELETE /api/users/:id/devices/:deviceId                -> { ok: true }
 *
 * Managers only. `canManageUser` decides every target; anything else is 403.
 */

const level = zEnum(ACCESS_LEVELS);
export const staffAccessSchema = strictObject({
  orders: level,
  job_work: level,
  challans: level,
  tracker: zEnum(["hidden", "view"]),
  color_recipes: level,
  masters: level,
  delete: boolean(),
} satisfies Record<AccessArea | "delete", unknown>);

/** The server normalizes phone and email again before saving. */
export const userInputSchema = strictObject({
  name: string().trim().min(1).max(100),
  phone: string().trim().max(24).nullable(),
  email: zEmail().trim().max(200).nullable(),
  role: zEnum(["admin", "staff"]),
  access: staffAccessSchema,
}).refine((value) => Boolean(value.phone || value.email), {
  message: "phone_or_email_required",
  path: ["phone"],
});
export type UserInput = ZodOutput<typeof userInputSchema>;

export type ManagedUser = AuthUser & { lastSeenAt: string | null };

export type ManagedDevice = {
  id: string;
  label: string;
  platform: string;
  lastSeenAt: string;
};

/** A code a trusted person created. Shown once; only a keyed hash is stored. */
export type IssuedCode = { code: string; expiresAt: string };

export type { AccessLevel, StaffAccess };
