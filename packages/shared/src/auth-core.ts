export type UserStatus = "pending" | "active" | "disabled";

export type AuthUser = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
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
  const email = user.email;
  if (
    !status ||
    typeof user.id !== "string" ||
    !user.id ||
    user.id.length > 36 ||
    typeof user.name !== "string" ||
    !user.name ||
    user.name.length > 100 ||
    typeof user.phone !== "string" ||
    !user.phone ||
    user.phone.length > 20 ||
    (email !== null && (typeof email !== "string" || email.length > 200)) ||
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
    phone: user.phone,
    email,
    status,
    authVersion: user.authVersion,
    createdAt: user.createdAt,
  };
}
