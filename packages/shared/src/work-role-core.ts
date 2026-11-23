import type { WorkRoleAccess } from "./work-role";

export const WORK_ROLE_PERMISSION_CATALOG = [
  "stock.view",
  "orders.view",
  "orders.manage",
  "receipts.manage",
  "job_work.manage",
  "job_work.settle",
  "masters.manage",
  "history.restore",
] as const;

export type WorkPermission = (typeof WORK_ROLE_PERMISSION_CATALOG)[number];

export function normalizeWorkRoleName(name: string): string {
  return name.normalize("NFKC").trim();
}

/** Store one locale-independent comparison key for the unique DB index. */
export function workRoleNameKey(name: string): string {
  return normalizeWorkRoleName(name).toLowerCase();
}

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
