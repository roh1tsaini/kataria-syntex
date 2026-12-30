/** Who a signed-in person is and what they may do. No Zod here: the first paint reads it. */

export const USER_ROLES = ["developer", "admin", "staff"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ACCESS_AREAS = [
  "orders",
  "job_work",
  "challans",
  "tracker",
  "color_recipes",
  "masters",
] as const;
export type AccessArea = (typeof ACCESS_AREAS)[number];

export const ACCESS_LEVELS = ["hidden", "view", "edit"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

/** Tracker only shows figures, so it never offers Edit. */
export const AREA_LEVELS: Readonly<Record<AccessArea, readonly AccessLevel[]>> =
  {
    orders: ACCESS_LEVELS,
    job_work: ACCESS_LEVELS,
    challans: ACCESS_LEVELS,
    tracker: ["hidden", "view"],
    color_recipes: ACCESS_LEVELS,
    masters: ACCESS_LEVELS,
  };

export const ACCESS_AREA_LABELS: Readonly<Record<AccessArea, string>> = {
  orders: "Orders",
  job_work: "Job work",
  challans: "Challans",
  tracker: "Tracker",
  color_recipes: "Color recipes",
  masters: "Masters",
};

export const ACCESS_LEVEL_LABELS: Readonly<Record<AccessLevel, string>> = {
  hidden: "Hidden",
  view: "View",
  edit: "Edit",
};

/** `developer` is only the stored name of the role; people read Main admin. */
export const USER_ROLE_LABELS: Readonly<Record<UserRole, string>> = {
  developer: "Main admin",
  admin: "Admin",
  staff: "Staff",
};

/** The stored staff access. Admins and the developer ignore it. */
export type StaffAccess = Readonly<
  Record<AccessArea, AccessLevel> & { delete: boolean }
>;

export const NO_ACCESS: StaffAccess = {
  orders: "hidden",
  job_work: "hidden",
  challans: "hidden",
  tracker: "hidden",
  color_recipes: "hidden",
  masters: "hidden",
  delete: false,
};

export type AccessHolder = Readonly<{ role: UserRole; access: StaffAccess }>;

export function parseUserRole(value: unknown): UserRole | null {
  return (USER_ROLES as readonly unknown[]).includes(value)
    ? (value as UserRole)
    : null;
}

/** Strict: anything malformed is null, and a caller must then deny access. */
export function parseStaffAccess(value: unknown): StaffAccess | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== ACCESS_AREAS.length + 1) return null;
  if (typeof row.delete !== "boolean") return null;
  const access = { ...NO_ACCESS, delete: row.delete };
  for (const area of ACCESS_AREAS) {
    const level = AREA_LEVELS[area].find((item) => item === row[area]);
    if (!level) return null;
    access[area] = level;
  }
  return access;
}

/** The developer and admins: full business access, History and user management. */
export function isManager(user: AccessHolder): boolean {
  return user.role === "developer" || user.role === "admin";
}

export function canView(user: AccessHolder, area: AccessArea): boolean {
  return isManager(user) || user.access[area] !== "hidden";
}

export function canEdit(user: AccessHolder, area: AccessArea): boolean {
  return isManager(user) || user.access[area] === "edit";
}

/** Deleting needs Edit in that area plus the separate Delete switch. Restoring needs the same. */
export function canDelete(user: AccessHolder, area: AccessArea): boolean {
  return isManager(user) || (canEdit(user, area) && user.access.delete);
}

export function canDeleteAnywhere(user: AccessHolder): boolean {
  return ACCESS_AREAS.some((area) => canDelete(user, area));
}

/** An admin manages staff only. The developer manages admins and staff. Nobody manages the developer here. */
export function canManageUser(
  manager: AccessHolder,
  target: Readonly<{ role: UserRole }>,
): boolean {
  if (manager.role === "developer") return target.role !== "developer";
  return manager.role === "admin" && target.role === "staff";
}
