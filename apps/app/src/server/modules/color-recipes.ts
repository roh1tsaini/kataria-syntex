import { and, asc, eq, isNull } from "drizzle-orm";
import type {
  ColorRecipeInput,
  ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { colorRecipes } from "../db/schema";
import type { Database, Db } from "../lib/db";
import { toIso } from "../lib/datetime";
import { generateId } from "../lib/token";

export class ColorRecipeError extends Error {
  constructor(public code: "not_found" | "invalid_request") {
    super(code);
  }
}

type ColorRecipeRow = typeof colorRecipes.$inferSelect;

function record(row: ColorRecipeRow): ColorRecipeRecord {
  return {
    id: row.id,
    colorName: row.colorName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Standalone color-name list, detached from the colors master: binning or
 * renaming a color never touches these rows, and they carry no history
 * counters, operation records or recycle-bin entries.
 */
export async function listColorRecipes(db: Db): Promise<ColorRecipeRecord[]> {
  const rows = await db
    .select()
    .from(colorRecipes)
    .where(isNull(colorRecipes.deletedAt))
    .orderBy(asc(colorRecipes.colorName), asc(colorRecipes.id));
  return rows.map(record);
}

export function createColorRecipe(
  db: Database,
  auth: AuthContext,
  input: ColorRecipeInput,
): Promise<ColorRecipeRecord> {
  return businessTransaction(db, auth, "masters.manage", async (tx) => {
    const now = toIso(new Date());
    const row: ColorRecipeRow = {
      id: generateId(),
      colorName: input.colorName,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    await tx.insert(colorRecipes).values(row);
    return record(row);
  });
}

export function updateColorRecipe(
  db: Database,
  auth: AuthContext,
  id: string,
  input: ColorRecipeInput,
): Promise<ColorRecipeRecord> {
  return businessTransaction(db, auth, "masters.manage", async (tx) => {
    const [current] = await tx
      .select()
      .from(colorRecipes)
      .where(and(eq(colorRecipes.id, id), isNull(colorRecipes.deletedAt)))
      .limit(1)
      .for("update");
    if (!current) throw new ColorRecipeError("not_found");
    const now = toIso(new Date());
    await tx
      .update(colorRecipes)
      .set({ colorName: input.colorName, updatedAt: now })
      .where(eq(colorRecipes.id, id));
    return record({ ...current, colorName: input.colorName, updatedAt: now });
  });
}
