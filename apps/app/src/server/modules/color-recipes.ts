import { and, asc, eq, isNull } from "drizzle-orm";
import type {
  ColorRecipeInput,
  ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { colorRecipes, colors, qualities } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { toIso } from "../lib/datetime";
import { generateId } from "../lib/token";

export class ColorRecipeError extends Error {
  constructor(public code: "not_found" | "invalid_request") {
    super(code);
  }
}

type StoredColorRecipeRow = typeof colorRecipes.$inferSelect;
type JoinedColorRecipeRow = StoredColorRecipeRow & { colorName: string };

function record(row: JoinedColorRecipeRow): ColorRecipeRecord {
  return {
    id: row.id,
    denier: row.denier,
    colorId: row.colorId,
    colorName: row.colorName,
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function validateInput(tx: Transaction, input: ColorRecipeInput) {
  const denier = input.denier.trim().toLowerCase();
  const denierRows = await tx
    .select({ name: qualities.name })
    .from(qualities)
    .where(isNull(qualities.deletedAt));
  const activeDeniers = new Set(
    denierRows.map((row) => row.name.trim().toLowerCase()),
  );
  if (!activeDeniers.has(denier)) throw new ColorRecipeError("invalid_request");

  const [color] = await tx
    .select({ id: colors.id, name: colors.name })
    .from(colors)
    .where(and(eq(colors.id, input.colorId), isNull(colors.deletedAt)))
    .limit(1);
  if (!color) throw new ColorRecipeError("invalid_request");
  return { colorName: color.name };
}

/** Recipes join the color name at read time and keep no history or recycle rows. */
export async function listColorRecipes(db: Db): Promise<ColorRecipeRecord[]> {
  const rows = await db
    .select({
      id: colorRecipes.id,
      denier: colorRecipes.denier,
      colorId: colorRecipes.colorId,
      colorName: colors.name,
      note: colorRecipes.note,
      createdAt: colorRecipes.createdAt,
      updatedAt: colorRecipes.updatedAt,
      deletedAt: colorRecipes.deletedAt,
    })
    .from(colorRecipes)
    .innerJoin(colors, eq(colors.id, colorRecipes.colorId))
    .where(isNull(colorRecipes.deletedAt))
    .orderBy(asc(colorRecipes.denier), asc(colors.name), asc(colorRecipes.id));
  return rows.map(record);
}

export function createColorRecipe(
  db: Database,
  auth: AuthContext,
  input: ColorRecipeInput,
): Promise<ColorRecipeRecord> {
  return businessTransaction(db, auth, "masters.manage", async (tx) => {
    const { colorName } = await validateInput(tx, input);
    const now = toIso(new Date());
    const row: JoinedColorRecipeRow = {
      id: generateId(),
      denier: input.denier,
      colorId: input.colorId,
      colorName,
      note: input.note,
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
    const { colorName } = await validateInput(tx, input);
    const now = toIso(new Date());
    await tx
      .update(colorRecipes)
      .set({
        denier: input.denier,
        colorId: input.colorId,
        note: input.note,
        updatedAt: now,
      })
      .where(eq(colorRecipes.id, id));
    return record({
      ...current,
      denier: input.denier,
      colorId: input.colorId,
      colorName,
      note: input.note,
      updatedAt: now,
    });
  });
}
