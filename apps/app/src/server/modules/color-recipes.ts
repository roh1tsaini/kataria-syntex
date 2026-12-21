import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  colorRecipeDenierKey,
  type ColorRecipeInput,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { appSettings, colorRecipes, colors, qualities } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { toIso } from "../lib/datetime";
import { generateId } from "../lib/token";

export type ColorRecipeErrorCode =
  "not_found" | "invalid_request" | "color_recipe_taken";

export class ColorRecipeError extends Error {
  constructor(public code: ColorRecipeErrorCode) {
    super(code);
  }

  get status(): 400 | 404 | 409 {
    if (this.code === "not_found") return 404;
    if (this.code === "color_recipe_taken") return 409;
    return 400;
  }
}

type StoredColorRecipeRow = typeof colorRecipes.$inferSelect;
type JoinedColorRecipeRow = StoredColorRecipeRow & { colorName: string };

const RECYCLE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const COLOR_RECIPE_SAVE_LOCK_KEY = "lock:color_recipe:save";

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

/**
 * One settings row serializes recipe saves so two staff saving the same denier
 * and color at the same moment cannot both pass the duplicate scan.
 */
async function lockColorRecipeSave(
  tx: Transaction,
  now: string,
): Promise<void> {
  await tx
    .insert(appSettings)
    .values({ key: COLOR_RECIPE_SAVE_LOCK_KEY, value: "1", updatedAt: now })
    .onDuplicateKeyUpdate({ set: { key: sql`${appSettings.key}` } });
  await tx
    .select({ key: appSettings.key })
    .from(appSettings)
    .where(eq(appSettings.key, COLOR_RECIPE_SAVE_LOCK_KEY))
    .for("update");
}

async function validateInput(tx: Transaction, input: ColorRecipeInput) {
  const denierKey = colorRecipeDenierKey(input.denier);
  const denierRows = await tx
    .select({ name: qualities.name })
    .from(qualities)
    .where(isNull(qualities.deletedAt));
  const activeDeniers = new Set(
    denierRows.map((row) => colorRecipeDenierKey(row.name)),
  );
  if (!activeDeniers.has(denierKey))
    throw new ColorRecipeError("invalid_request");

  const [color] = await tx
    .select({ id: colors.id, name: colors.name })
    .from(colors)
    .where(and(eq(colors.id, input.colorId), isNull(colors.deletedAt)))
    .limit(1);
  if (!color) throw new ColorRecipeError("invalid_request");
  return { colorName: color.name, denierKey };
}

async function assertUniqueColorRecipePair(
  tx: Transaction,
  denierKey: string,
  colorId: string,
  excludeId?: string,
): Promise<void> {
  // Active rows are a short list per color; compare folded spellings in code
  // because the database cannot index the normalized denier.
  const rows = await tx
    .select({ id: colorRecipes.id, denier: colorRecipes.denier })
    .from(colorRecipes)
    .where(
      and(isNull(colorRecipes.deletedAt), eq(colorRecipes.colorId, colorId)),
    );
  if (
    rows.some(
      (row) =>
        row.id !== excludeId && colorRecipeDenierKey(row.denier) === denierKey,
    )
  )
    throw new ColorRecipeError("color_recipe_taken");
}

/** Recipes join the color name at read time and keep no history rows. */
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
    const { colorName, denierKey } = await validateInput(tx, input);
    const now = toIso(new Date());
    await lockColorRecipeSave(tx, now);
    await assertUniqueColorRecipePair(tx, denierKey, input.colorId);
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
    const { colorName, denierKey } = await validateInput(tx, input);
    const now = toIso(new Date());
    await lockColorRecipeSave(tx, now);
    await assertUniqueColorRecipePair(tx, denierKey, input.colorId, id);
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

export function deleteColorRecipe(
  db: Database,
  auth: AuthContext,
  id: string,
): Promise<void> {
  return businessTransaction(db, auth, "masters.manage", async (tx) => {
    const [current] = await tx
      .select({ id: colorRecipes.id })
      .from(colorRecipes)
      .where(and(eq(colorRecipes.id, id), isNull(colorRecipes.deletedAt)))
      .limit(1)
      .for("update");
    if (!current) throw new ColorRecipeError("not_found");
    const now = toIso(new Date());
    await lockColorRecipeSave(tx, now);
    await tx
      .update(colorRecipes)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(colorRecipes.id, id));
  });
}

export function restoreColorRecipe(
  db: Database,
  auth: AuthContext,
  id: string,
): Promise<ColorRecipeRecord> {
  return businessTransaction(
    db,
    auth,
    ["masters.manage", "history.restore"],
    async (tx) => {
      const [current] = await tx
        .select()
        .from(colorRecipes)
        .where(and(eq(colorRecipes.id, id), isNotNull(colorRecipes.deletedAt)))
        .limit(1)
        .for("update");
      if (
        !current?.deletedAt ||
        Date.parse(current.deletedAt) + RECYCLE_RETENTION_MS <= Date.now()
      )
        throw new ColorRecipeError("not_found");
      const { colorName, denierKey } = await validateInput(tx, {
        denier: current.denier,
        colorId: current.colorId,
        note: current.note,
      });
      const now = toIso(new Date());
      await lockColorRecipeSave(tx, now);
      await assertUniqueColorRecipePair(tx, denierKey, current.colorId, id);
      await tx
        .update(colorRecipes)
        .set({ deletedAt: null, updatedAt: now })
        .where(eq(colorRecipes.id, id));
      return record({
        ...current,
        colorName,
        deletedAt: null,
        updatedAt: now,
      });
    },
  );
}
