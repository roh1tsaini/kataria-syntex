import type { UserRole } from "./auth";

export function parseUserRole(value: unknown): UserRole | null {
  return value === "super_admin" || value === "staff" ? value : null;
}
