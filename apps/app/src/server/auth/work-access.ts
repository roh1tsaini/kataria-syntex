import { eq } from "drizzle-orm";
import type { WorkRoleAccess } from "@kataria-syntex/shared/work-role-core";
import { workRoleAccessSchema } from "@kataria-syntex/shared/work-role";
import { workRoleFromRow, workRoles } from "../db/work-roles";
import type { Db } from "../lib/db";

export async function readWorkRoleAccess(
  db: Db,
  id: string | null | undefined,
  lock = false,
): Promise<WorkRoleAccess | null> {
  if (!id) return null;
  const query = db
    .select()
    .from(workRoles)
    .where(eq(workRoles.id, id))
    .limit(1);
  const [row] = await (lock ? query.for("update") : query);
  if (!row) return null;
  return workRoleAccessFromRow(row);
}

export function workRoleAccessFromRow(
  row: typeof workRoles.$inferSelect | null,
): WorkRoleAccess | null {
  if (!row) return null;
  const role = workRoleFromRow(row);
  return workRoleAccessSchema.parse({
    id: role.id,
    name: role.name,
    permissions: role.permissions,
    allWorkPermissions: role.allWorkPermissions,
    version: role.version,
  });
}
