import { parseWorkRoleAccess, type WorkRoleAccess } from "./work-role-core";

export type UserRole = "super_admin" | "staff";

export type AuthUser = {
  id: string;
  phone: string | null;
  email: string | null;
  username: string | null;
  name: string;
  role: UserRole;
  workRole: WorkRoleAccess | null;
  permissionVersion: number;
};

export function parseUserRole(value: unknown): UserRole | null {
  return value === "super_admin" || value === "staff" ? value : null;
}

/** Cached and network profiles use the same role boundary. An old profile cannot default to business access. */
export function parseAuthUser(value: unknown): AuthUser | null {
  if (!value || typeof value !== "object") return null;
  const user = value as Record<string, unknown>;
  const role = parseUserRole(user.role);
  // A profile without an explicit work-role field is stale and must not be
  // treated as unassigned access; the owner carries an explicit null.
  if (!("workRole" in user)) return null;
  const workRole =
    user.workRole === null ? null : parseWorkRoleAccess(user.workRole);
  if (
    !role ||
    (user.workRole !== null && workRole === null) ||
    typeof user.id !== "string" ||
    !user.id ||
    user.id.length > 36 ||
    typeof user.name !== "string" ||
    !user.name ||
    user.name.length > 100 ||
    (user.phone !== null && typeof user.phone !== "string") ||
    (typeof user.phone === "string" && user.phone.length > 20) ||
    (user.email !== null && typeof user.email !== "string") ||
    (typeof user.email === "string" && user.email.length > 200) ||
    (user.username !== null && typeof user.username !== "string") ||
    (typeof user.username === "string" &&
      !/^[a-z][a-z0-9._-]{2,31}$/.test(user.username)) ||
    typeof user.permissionVersion !== "number" ||
    !Number.isSafeInteger(user.permissionVersion) ||
    user.permissionVersion < 1 ||
    user.permissionVersion > 2_147_483_647
  )
    return null;
  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    email: user.email,
    username: user.username,
    role,
    workRole,
    permissionVersion: user.permissionVersion,
  };
}
