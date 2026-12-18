import { and, inArray, isNull } from "drizzle-orm";
import { colors } from "../db/schema";
import type { Transaction } from "./db";

/**
 * Every referenced color must exist and not be binned. A locking read sorts by
 * id so concurrent saves lock colors in one order. The caller passes the error
 * factory that fits its domain.
 */
export async function validateColorsExist(
  tx: Transaction,
  colorIds: readonly string[],
  options: { lock?: boolean; missing: () => Error },
): Promise<void> {
  const unique = [...new Set(colorIds)];
  if (!unique.length) return;
  const base = tx
    .select({ id: colors.id })
    .from(colors)
    .where(and(inArray(colors.id, unique), isNull(colors.deletedAt)));
  const rows = options.lock
    ? await base.orderBy(colors.id).for("update")
    : await base;
  if (rows.length !== unique.length) throw options.missing();
}
