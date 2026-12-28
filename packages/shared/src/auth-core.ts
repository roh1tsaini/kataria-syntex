import {
  parseStaffAccess,
  parseUserRole,
  type StaffAccess,
  type UserRole,
} from "./access";

export type UserStatus = "pending" | "active" | "disabled";

export type AuthUser = {
  id: string;
  name: string;
  /** At least one of phone and email is set. */
  phone: string | null;
  email: string | null;
  role: UserRole;
  access: StaffAccess;
  status: UserStatus;
  authVersion: number;
  createdAt: string;
};

export function parseUserStatus(value: unknown): UserStatus | null {
  return value === "pending" || value === "active" || value === "disabled"
    ? value
    : null;
}

const AUTH_USER_KEYS = [
  "id",
  "name",
  "phone",
  "email",
  "role",
  "access",
  "status",
  "authVersion",
  "createdAt",
] as const;

/** Cached and network profiles use the same shape. A stale profile is rejected. */
export function parseAuthUser(value: unknown): AuthUser | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const user = value as Record<string, unknown>;
  if (Object.keys(user).length !== AUTH_USER_KEYS.length) return null;
  for (const key of AUTH_USER_KEYS) if (!(key in user)) return null;
  const status = parseUserStatus(user.status);
  const role = parseUserRole(user.role);
  const access = parseStaffAccess(user.access);
  const { phone, email } = user;
  if (
    !status ||
    !role ||
    !access ||
    typeof user.id !== "string" ||
    !user.id ||
    user.id.length > 36 ||
    typeof user.name !== "string" ||
    !user.name ||
    user.name.length > 100 ||
    (phone !== null &&
      (typeof phone !== "string" || !phone || phone.length > 20)) ||
    (email !== null &&
      (typeof email !== "string" || !email || email.length > 200)) ||
    (!phone && !email) ||
    typeof user.authVersion !== "number" ||
    !Number.isSafeInteger(user.authVersion) ||
    user.authVersion < 1 ||
    user.authVersion > 2_147_483_647 ||
    typeof user.createdAt !== "string" ||
    !user.createdAt ||
    user.createdAt.length > 24
  )
    return null;
  return {
    id: user.id,
    name: user.name,
    phone,
    email,
    role,
    access,
    status,
    authVersion: user.authVersion,
    createdAt: user.createdAt,
  };
}

/** Capitals and digits without look-alikes: no 0, O, 1, I or L. */
export const LOGIN_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const LOGIN_CODE_LENGTH = 8;

/** What a person typed or pasted, without spaces and dashes, in capitals. */
export function normalizeLoginCode(value: string): string {
  return value.replace(/[\s-]/g, "").toUpperCase();
}

export function isLoginCode(value: string): boolean {
  return (
    value.length === LOGIN_CODE_LENGTH &&
    [...value].every((char) => LOGIN_CODE_ALPHABET.includes(char))
  );
}

/** Shown in two groups, for example `K7MP-4XRT`. */
export function formatLoginCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
