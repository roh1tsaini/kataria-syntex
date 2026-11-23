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

export type ManagementAction = (typeof MANAGEMENT_ACTIONS)[number];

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
