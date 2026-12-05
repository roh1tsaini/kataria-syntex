import { and, asc, eq } from "drizzle-orm";
import { workRoleNameKey } from "@kataria-syntex/shared/work-role-core";
import {
  workRoleInputSchema,
  workRoleUpdateInputSchema,
} from "@kataria-syntex/shared/work-role";
import type {
  WorkRole,
  WorkRoleInput,
  WorkRoleUpdateInput,
} from "@kataria-syntex/shared/work-role";
import { workRoleFromRow, workRoles } from "../db/work-roles";
import type { TelegramActionInput } from "../db/telegram-admin";
import { changedRows, isDuplicateKey, type Database } from "../lib/db";
import { AuthFlowError } from "./errors";
import {
  managementMutation,
  managementRead,
  type ManagementActor,
} from "./management";
import { generateId } from "../lib/token";

function validInput(input: unknown): WorkRoleInput {
  const parsed = workRoleInputSchema.safeParse(input);
  if (!parsed.success) throw new AuthFlowError("invalid_request");
  return parsed.data;
}

function validUpdateInput(input: unknown): WorkRoleUpdateInput {
  const parsed = workRoleUpdateInputSchema.safeParse(input);
  if (!parsed.success) throw new AuthFlowError("invalid_request");
  return parsed.data;
}

function roleFields(input: WorkRoleInput) {
  return {
    name: input.name,
    permissions: input.permissions,
    allWorkPermissions: input.allWorkPermissions,
  };
}

/** Canonical Telegram proposal; the mutation uses this same normalized input. */
export function workRoleCreateAction(rawInput: unknown): TelegramActionInput {
  const input = validInput(rawInput);
  return { kind: "role.create", payload: roleFields(input) };
}

/** Role IDs are part of the action payload, not user-lock targets. */
export function workRoleUpdateAction(
  id: string,
  rawInput: unknown,
): TelegramActionInput {
  const input = validUpdateInput(rawInput);
  return {
    kind: "role.update",
    payload: { roleId: id, version: input.version, ...roleFields(input) },
  };
}

function duplicateName(error: unknown): never {
  if (isDuplicateKey(error)) throw new AuthFlowError("operation_conflict", 409);
  throw error;
}

export async function listWorkRoles(
  db: Database,
  actor: ManagementActor,
): Promise<WorkRole[]> {
  return managementRead(db, actor, async (tx) => {
    const rows = await tx
      .select()
      .from(workRoles)
      .orderBy(asc(workRoles.name), asc(workRoles.id));
    return rows.map(workRoleFromRow);
  });
}

export async function createWorkRole(
  db: Database,
  actor: ManagementActor,
  rawInput: unknown,
): Promise<WorkRole> {
  const input = validInput(rawInput);
  const action = workRoleCreateAction(input);
  try {
    return await managementMutation(
      db,
      actor,
      action,
      async (tx, authority) => {
        const at = new Date().toISOString();
        const row = {
          id: generateId(),
          name: input.name,
          nameKey: workRoleNameKey(input.name),
          permissions: JSON.stringify(input.permissions),
          allWorkPermissions: input.allWorkPermissions ? 1 : 0,
          version: 1,
          createdAt: at,
          updatedAt: at,
          createdBy: authority.actorReference,
          updatedBy: authority.actorReference,
        };
        await tx.insert(workRoles).values(row);
        return { result: workRoleFromRow(row), subjectId: row.id };
      },
    );
  } catch (error) {
    duplicateName(error);
  }
}

export async function updateWorkRole(
  db: Database,
  actor: ManagementActor,
  id: string,
  rawInput: unknown,
): Promise<WorkRole> {
  const input = validUpdateInput(rawInput);
  const action = workRoleUpdateAction(id, input);
  try {
    return await managementMutation(
      db,
      actor,
      action,
      async (tx, authority) => {
        const current = (
          await tx
            .select()
            .from(workRoles)
            .where(eq(workRoles.id, id))
            .limit(1)
            .for("update")
        )[0];
        if (!current) throw new AuthFlowError("not_found", 404);
        if (
          current.version !== input.version ||
          current.version >= 2_147_483_647
        )
          throw new AuthFlowError("operation_conflict", 409);

        const at = new Date().toISOString();
        const nextVersion = current.version + 1;
        const update = await tx
          .update(workRoles)
          .set({
            name: input.name,
            nameKey: workRoleNameKey(input.name),
            permissions: JSON.stringify(input.permissions),
            allWorkPermissions: input.allWorkPermissions ? 1 : 0,
            version: nextVersion,
            updatedAt: at,
            updatedBy: authority.actorReference,
          })
          .where(
            and(eq(workRoles.id, id), eq(workRoles.version, input.version)),
          );
        if (changedRows(update) !== 1)
          throw new AuthFlowError("operation_conflict", 409);

        const role = workRoleFromRow({
          ...current,
          name: input.name,
          nameKey: workRoleNameKey(input.name),
          permissions: JSON.stringify(input.permissions),
          allWorkPermissions: input.allWorkPermissions ? 1 : 0,
          version: nextVersion,
          updatedAt: at,
          updatedBy: authority.actorReference,
        });
        return { result: role, subjectId: id };
      },
    );
  } catch (error) {
    duplicateName(error);
  }
}
