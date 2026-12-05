import {
  and,
  asc,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { registerCursorSchema } from "@kataria-syntex/shared/register-page";
import type { ZodType } from "zod";

export const REGISTER_BATCH = 50;

export async function registerScope(
  auth: {
    userId: string;
    permissionVersion: number;
    workRoleId?: string | null;
    workRoleVersion?: number;
  },
  dataset: string,
  criteria: object,
) {
  const input = JSON.stringify([
    auth.userId,
    auth.permissionVersion,
    auth.workRoleId,
    auth.workRoleVersion,
    dataset,
    criteria,
  ]);
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export function readRegisterCursor(cursor: string | undefined, scope: string) {
  return readScopedCursor(cursor, scope, registerCursorSchema);
}

export function readScopedCursor<T extends { scope: string }>(
  cursor: string | undefined,
  scope: string,
  schema: ZodType<T>,
) {
  if (cursor === undefined) return undefined;
  try {
    const parsed = schema.safeParse(JSON.parse(cursor) as unknown);
    return parsed.success && parsed.data.scope === scope ? parsed.data : null;
  } catch {
    return null;
  }
}

export function registerWords(query: string | undefined) {
  return (query ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export function containsWord(word: string, ...fields: SQLWrapper[]) {
  return or(...fields.map((field) => sql`instr(lower(${field}), ${word}) > 0`));
}

/** Tie breakers retain their own direction. NULL sorts last in either direction. */
export function registerOrder(
  field: SQLWrapper,
  direction: "asc" | "desc",
  nullable = false,
) {
  return [
    ...(nullable ? [asc(isNull(field))] : []),
    (direction === "asc" ? asc : desc)(field),
  ];
}

export function oppositeDirection(direction: "asc" | "desc"): "asc" | "desc" {
  return direction === "asc" ? "desc" : "asc";
}

export function registerAfter(
  field: SQLWrapper,
  direction: "asc" | "desc",
  value: string | number | null,
  tie: SQL | undefined,
  nullable = false,
) {
  if (value === null) return and(isNull(field), tie);
  const after = direction === "asc" ? gt : lt;
  return or(
    after(field, value),
    and(eq(field, value), tie),
    nullable ? isNull(field) : undefined,
  );
}

export function registerBefore(
  field: SQLWrapper,
  direction: "asc" | "desc",
  value: string | number | null,
  reverseTie: SQL | undefined,
  nullable = false,
) {
  if (value === null)
    return nullable
      ? or(isNotNull(field), and(isNull(field), reverseTie))
      : undefined;
  return registerAfter(
    field,
    oppositeDirection(direction),
    value,
    reverseTie,
    false,
  );
}
