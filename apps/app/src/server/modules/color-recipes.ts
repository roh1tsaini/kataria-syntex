import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  sortColorRecipes,
  type ColorRecipeInput,
  type ColorRecipeRecord,
} from "@kataria-syntex/shared/color-recipes";
import { RECYCLE_RETENTION_MS } from "@kataria-syntex/shared/recycle-bin";
import { businessTransaction } from "../auth/permissions";
import type { Actor } from "../auth/session";
import { appSettings, colorRecipes, colors, qualities } from "../db/schema";
import type { Database, Db, Transaction } from "../lib/db";
import { toIso } from "../lib/datetime";
import { generateId } from "../lib/token";
import {
  historyActor,
  historyChanges,
  recordHistory,
  type HistoryFields,
  type HistoryRecord,
} from "./history";

type ColorRecipeErrorCode =
  | "not_found"
  | "invalid_request"
  | "color_recipe_taken"
  | "color_recipe_master_binned";

export class ColorRecipeError extends Error {
  constructor(public code: ColorRecipeErrorCode) {
    super(code);
  }

  get status(): 400 | 404 | 409 {
    if (this.code === "not_found") return 404;
    if (
      this.code === "color_recipe_taken" ||
      this.code === "color_recipe_master_binned"
    )
      return 409;
    return 400;
  }
}

type StoredColorRecipeRow = typeof colorRecipes.$inferSelect;
type JoinedColorRecipeRow = StoredColorRecipeRow & {
  denier: string;
  colorName: string;
};

const COLOR_RECIPE_SAVE_LOCK_KEY = "lock:color_recipe:save";

function record(row: JoinedColorRecipeRow): ColorRecipeRecord {
  return {
    id: row.id,
    qualityId: row.qualityId,
    denier: row.denier,
    colorId: row.colorId,
    colorName: row.colorName,
    note: row.note,
    swatchHex: row.swatchHex,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function recipeHistory(
  action: HistoryRecord["action"],
  recipe: { id: string; denier: string; colorName: string },
  changes?: HistoryRecord["changes"],
): HistoryRecord {
  return {
    area: "color_recipes",
    action,
    entityId: recipe.id,
    title: `Color recipe ${recipe.denier}, ${recipe.colorName}`,
    changes,
  };
}

const recipeFields = (recipe: {
  denier: string;
  colorName: string;
  note: string | null;
  swatchHex: string | null;
}): HistoryFields => ({
  Denier: recipe.denier,
  Color: recipe.colorName,
  Note: recipe.note,
  Swatch: recipe.swatchHex,
});

/** Names for a recipe's stored ids, binned masters included. */
async function recipeNames(
  tx: Transaction,
  input: Pick<ColorRecipeInput, "qualityId" | "colorId">,
) {
  const [names] = await tx
    .select({ denier: qualities.name, colorName: colors.name })
    .from(qualities)
    .innerJoin(colors, eq(colors.id, input.colorId))
    .where(eq(qualities.id, input.qualityId))
    .limit(1);
  return names ?? { denier: "", colorName: "" };
}

/**
 * One settings row serializes recipe saves so two staff saving the same quality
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

async function validateInput(
  tx: Transaction,
  input: Pick<ColorRecipeInput, "qualityId" | "colorId">,
  options: { allowDeletedQuality?: boolean; allowDeletedColor?: boolean } = {},
) {
  const [quality] = await tx
    .select({ id: qualities.id, name: qualities.name })
    .from(qualities)
    .where(
      options.allowDeletedQuality
        ? eq(qualities.id, input.qualityId)
        : and(eq(qualities.id, input.qualityId), isNull(qualities.deletedAt)),
    )
    .limit(1)
    .for("update");
  if (!quality) throw new ColorRecipeError("invalid_request");

  const [color] = await tx
    .select({ id: colors.id, name: colors.name })
    .from(colors)
    .where(
      options.allowDeletedColor
        ? eq(colors.id, input.colorId)
        : and(eq(colors.id, input.colorId), isNull(colors.deletedAt)),
    )
    .limit(1)
    .for("update");
  if (!color) throw new ColorRecipeError("invalid_request");
  return { denier: quality.name, colorName: color.name };
}

async function validateRestoreMasters(
  tx: Transaction,
  input: Pick<ColorRecipeInput, "qualityId" | "colorId">,
) {
  const [quality] = await tx
    .select({
      id: qualities.id,
      name: qualities.name,
      deletedAt: qualities.deletedAt,
    })
    .from(qualities)
    .where(eq(qualities.id, input.qualityId))
    .limit(1)
    .for("update");
  if (!quality) throw new ColorRecipeError("invalid_request");
  if (quality.deletedAt)
    throw new ColorRecipeError("color_recipe_master_binned");
  const [color] = await tx
    .select({
      id: colors.id,
      name: colors.name,
      deletedAt: colors.deletedAt,
    })
    .from(colors)
    .where(eq(colors.id, input.colorId))
    .limit(1)
    .for("update");
  if (!color) throw new ColorRecipeError("invalid_request");
  if (color.deletedAt) throw new ColorRecipeError("color_recipe_master_binned");
  return { denier: quality.name, colorName: color.name };
}

async function assertUniqueColorRecipePair(
  tx: Transaction,
  qualityId: string,
  colorId: string,
  excludeId?: string,
): Promise<void> {
  const rows = await tx
    .select({ id: colorRecipes.id })
    .from(colorRecipes)
    .where(
      and(
        isNull(colorRecipes.deletedAt),
        eq(colorRecipes.qualityId, qualityId),
        eq(colorRecipes.colorId, colorId),
      ),
    )
    .for("update");
  if (rows.some((row) => row.id !== excludeId))
    throw new ColorRecipeError("color_recipe_taken");
}

/** Recipes join the live quality and color names. */
export async function listColorRecipes(db: Db): Promise<ColorRecipeRecord[]> {
  const rows = await db
    .select({
      id: colorRecipes.id,
      qualityId: colorRecipes.qualityId,
      denier: qualities.name,
      colorId: colorRecipes.colorId,
      colorName: colors.name,
      note: colorRecipes.note,
      swatchHex: colorRecipes.swatchHex,
      createdAt: colorRecipes.createdAt,
      updatedAt: colorRecipes.updatedAt,
      deletedAt: colorRecipes.deletedAt,
    })
    .from(colorRecipes)
    .innerJoin(qualities, eq(qualities.id, colorRecipes.qualityId))
    .innerJoin(colors, eq(colors.id, colorRecipes.colorId))
    .where(isNull(colorRecipes.deletedAt))
    .orderBy(asc(colorRecipes.id));
  return sortColorRecipes(rows.map(record));
}

export function createColorRecipe(
  db: Database,
  auth: Actor,
  input: ColorRecipeInput,
): Promise<ColorRecipeRecord> {
  return businessTransaction(db, auth, async (tx) => {
    const now = toIso(new Date());
    await lockColorRecipeSave(tx, now);
    const { denier, colorName } = await validateInput(tx, input);
    await assertUniqueColorRecipePair(tx, input.qualityId, input.colorId);
    const id = generateId();
    await tx.insert(colorRecipes).values({
      id,
      qualityId: input.qualityId,
      colorId: input.colorId,
      note: input.note,
      swatchHex: input.swatchHex,
      createdAt: now,
      updatedAt: now,
    });
    await recordHistory(tx, historyActor(auth), [
      recipeHistory("added", { id, denier, colorName }),
    ]);
    return record({
      id,
      qualityId: input.qualityId,
      denier,
      colorId: input.colorId,
      colorName,
      note: input.note,
      swatchHex: input.swatchHex,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
  });
}

export function updateColorRecipe(
  db: Database,
  auth: Actor,
  id: string,
  input: ColorRecipeInput,
): Promise<ColorRecipeRecord> {
  return businessTransaction(db, auth, async (tx) => {
    const now = toIso(new Date());
    await lockColorRecipeSave(tx, now);
    const [current] = await tx
      .select()
      .from(colorRecipes)
      .where(and(eq(colorRecipes.id, id), isNull(colorRecipes.deletedAt)))
      .limit(1)
      .for("update");
    if (!current) throw new ColorRecipeError("not_found");
    // Editing the note keeps existing references even after their masters
    // were binned; choosing a different quality or color still needs a live one.
    const { denier, colorName } = await validateInput(tx, input, {
      allowDeletedQuality: input.qualityId === current.qualityId,
      allowDeletedColor: input.colorId === current.colorId,
    });
    await assertUniqueColorRecipePair(tx, input.qualityId, input.colorId, id);
    await tx
      .update(colorRecipes)
      .set({
        qualityId: input.qualityId,
        colorId: input.colorId,
        note: input.note,
        swatchHex: input.swatchHex,
        updatedAt: now,
      })
      .where(eq(colorRecipes.id, id));
    const names =
      input.qualityId === current.qualityId && input.colorId === current.colorId
        ? { denier, colorName }
        : await recipeNames(tx, current);
    await recordHistory(tx, historyActor(auth), [
      recipeHistory(
        "edited",
        { id, denier, colorName },
        historyChanges(
          recipeFields({ ...current, ...names }),
          recipeFields({
            denier,
            colorName,
            note: input.note,
            swatchHex: input.swatchHex,
          }),
        ),
      ),
    ]);
    return record({
      ...current,
      qualityId: input.qualityId,
      denier,
      colorId: input.colorId,
      colorName,
      note: input.note,
      swatchHex: input.swatchHex,
      updatedAt: now,
    });
  });
}

export function deleteColorRecipe(
  db: Database,
  auth: Actor,
  id: string,
): Promise<void> {
  return businessTransaction(db, auth, async (tx) => {
    const now = toIso(new Date());
    await lockColorRecipeSave(tx, now);
    const [current] = await tx
      .select({
        qualityId: colorRecipes.qualityId,
        colorId: colorRecipes.colorId,
      })
      .from(colorRecipes)
      .where(and(eq(colorRecipes.id, id), isNull(colorRecipes.deletedAt)))
      .limit(1)
      .for("update");
    if (!current) throw new ColorRecipeError("not_found");
    await tx
      .update(colorRecipes)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(colorRecipes.id, id));
    const names = await recipeNames(tx, current);
    await recordHistory(tx, historyActor(auth), [
      recipeHistory("deleted", { id, ...names }),
    ]);
  });
}

export function restoreColorRecipe(
  db: Database,
  auth: Actor,
  id: string,
): Promise<ColorRecipeRecord> {
  return businessTransaction(db, auth, async (tx) => {
    const now = toIso(new Date());
    await lockColorRecipeSave(tx, now);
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
    const { denier, colorName } = await validateRestoreMasters(tx, {
      qualityId: current.qualityId,
      colorId: current.colorId,
    });
    await assertUniqueColorRecipePair(
      tx,
      current.qualityId,
      current.colorId,
      id,
    );
    await tx
      .update(colorRecipes)
      .set({ deletedAt: null, updatedAt: now })
      .where(eq(colorRecipes.id, id));
    await recordHistory(tx, historyActor(auth), [
      recipeHistory("restored", { id, denier, colorName }),
    ]);
    return record({
      ...current,
      denier,
      colorName,
      deletedAt: null,
      updatedAt: now,
    });
  });
}
