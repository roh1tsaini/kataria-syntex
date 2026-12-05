import {
  index,
  int,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { workRoleSchema } from "@kataria-syntex/shared/work-role";
import type { WorkRole } from "@kataria-syntex/shared/work-role";

export const workRoles = mysqlTable(
  "work_roles",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    name: varchar("name", { length: 60 }).notNull(),
    nameKey: varchar("name_key", { length: 240 }).notNull(),
    permissions: text("permissions").notNull(),
    allWorkPermissions: int("all_work_permissions").notNull().default(0),
    version: int("version").notNull().default(1),
    createdAt: varchar("created_at", { length: 24 }).notNull(),
    updatedAt: varchar("updated_at", { length: 24 }).notNull(),
    createdBy: varchar("created_by", { length: 36 }).notNull(),
    updatedBy: varchar("updated_by", { length: 36 }).notNull(),
  },
  (table) => [
    uniqueIndex("idx_work_roles_name_key").on(table.nameKey),
    index("idx_work_roles_name").on(table.name),
  ],
);

type WorkRoleRow = typeof workRoles.$inferSelect;

export function workRoleFromRow(row: WorkRoleRow): WorkRole {
  let permissions: unknown;
  try {
    permissions = JSON.parse(row.permissions);
  } catch {
    throw new Error("invalid_work_role_permissions");
  }
  if (row.allWorkPermissions !== 0 && row.allWorkPermissions !== 1)
    throw new Error("invalid_work_role_all_permissions");
  return workRoleSchema.parse({
    id: row.id,
    name: row.name,
    permissions,
    allWorkPermissions: row.allWorkPermissions === 1,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
  });
}
