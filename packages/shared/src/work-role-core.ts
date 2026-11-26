export const WORK_ROLE_PERMISSION_CATALOG = [
  "stock.view",
  "orders.view",
  "orders.manage",
  "receipts.manage",
  "job_work.manage",
  "job_work.settle",
  "masters.manage",
  "packing.manage",
  "challans.manage",
  "history.restore",
  "pvc.manage",
] as const;

export type WorkPermission = (typeof WORK_ROLE_PERMISSION_CATALOG)[number];

export type WorkRoleAccess = {
  id: string;
  name: string;
  permissions: WorkPermission[];
  allWorkPermissions: boolean;
  version: number;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PERMISSION_ORDER = new Map<string, number>(
  WORK_ROLE_PERMISSION_CATALOG.map((permission, index) => [permission, index]),
);
const MAX_VERSION = 2_147_483_647;

export function parseWorkRoleAccess(value: unknown): WorkRoleAccess | null {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return null;
  const keys = Object.keys(value);
  if (keys.length !== 5) return null;
  const role = value as Record<string, unknown>;
  if (
    typeof role.id !== "string" ||
    !UUID_PATTERN.test(role.id) ||
    typeof role.name !== "string" ||
    role.name.length < 1 ||
    role.name.length > 60 ||
    !Array.isArray(role.permissions) ||
    role.permissions.length > WORK_ROLE_PERMISSION_CATALOG.length ||
    typeof role.allWorkPermissions !== "boolean" ||
    typeof role.version !== "number" ||
    !Number.isSafeInteger(role.version) ||
    role.version < 1 ||
    role.version > MAX_VERSION
  ) {
    return null;
  }
  let previousOrder = -1;
  const permissions: WorkPermission[] = [];
  for (const item of role.permissions) {
    if (typeof item !== "string") return null;
    const order = PERMISSION_ORDER.get(item);
    if (order === undefined || order <= previousOrder) return null;
    previousOrder = order;
    permissions.push(item as WorkPermission);
  }
  if (
    role.allWorkPermissions &&
    permissions.length !== WORK_ROLE_PERMISSION_CATALOG.length
  ) {
    return null;
  }
  return {
    id: role.id,
    name: role.name,
    permissions,
    allWorkPermissions: role.allWorkPermissions,
    version: role.version,
  };
}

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
