import { and, eq, isNull } from "drizzle-orm";
import type { RecycleItem } from "@kataria-syntex/shared/business";
import { fmtDay } from "@kataria-syntex/shared/format";
import { masterInputSchema } from "@kataria-syntex/shared/masters";
import type { MasterInput, MasterRecord } from "@kataria-syntex/shared/masters";
import type { StockOperationReference } from "@kataria-syntex/shared/stock-operation-core";
import { operationRequestResultSchema } from "@kataria-syntex/shared/packing-challan";
import { removedRecipeSchema } from "@kataria-syntex/shared/color-recipe-save";
import type {
  ColorRecipeDelete,
  ColorRecipeSave,
} from "@kataria-syntex/shared/color-recipe-save";
import { businessTransaction } from "../auth/permissions";
import type { AuthContext } from "../auth/session";
import { colors, operationRecords } from "../db/schema";
import type { Database, Transaction } from "../lib/db";
import { appendVersion, historyCutoff } from "../lib/history";
import { versionColorRecipes } from "../lib/history-counters";
import { executeStockOperation } from "../lib/stock-operation";
import { colorMasterRecord, masterInputsEqual } from "./masters";
import { mergeRecipe, RegisterError } from "./operation-register-rules";

type Color = Extract<MasterRecord, { kind: "color" }>;
type ColorFields = Extract<MasterInput, { kind: "color" }>;

async function lockColor(tx: Transaction, id: string): Promise<Color> {
  const [current] = await tx
    .select()
    .from(colors)
    .where(and(eq(colors.id, id), isNull(colors.deletedAt)))
    .limit(1)
    .for("update");
  if (!current) throw new RegisterError("not_found", 404);
  return colorMasterRecord(current);
}

async function writeColor(
  tx: Transaction,
  current: Color | null,
  input: ColorFields,
  id: string,
  userId: string,
  now: string,
) {
  if (current && masterInputsEqual(current, input)) return;
  const versioned = await versionColorRecipes(
    tx,
    masterInputSchema.parse(input),
    current ?? undefined,
    id,
  );
  if (versioned.kind !== "color")
    throw new RegisterError("invalid_request", 400);
  const values = {
    name: versioned.name,
    code: versioned.code,
    partyId: versioned.partyId,
    notes: versioned.notes,
    recipes: JSON.stringify(versioned.recipes),
    isDark: Number(versioned.isDark),
    updatedAt: now,
  };
  if (current) await tx.update(colors).set(values).where(eq(colors.id, id));
  else await tx.insert(colors).values({ id, ...values, createdAt: now });
  await appendVersion(tx, {
    entity: "color",
    recordId: id,
    kind: current ? "edit" : "create",
    before: current ? masterInputSchema.parse(current) : null,
    data: versioned,
    userId,
  });
}

export function saveColorRecipe(
  db: Database,
  auth: AuthContext,
  input: ColorRecipeSave,
  reference: StockOperationReference,
) {
  return businessTransaction(db, auth, "masters.manage", (tx) =>
    executeStockOperation(
      tx,
      {
        ...reference,
        userId: auth.userId,
        scope: "color-recipe.save",
        payload: input,
      },
      operationRequestResultSchema,
      async () => {
        const id = input.colorId ?? crypto.randomUUID();
        const current = input.colorId ? await lockColor(tx, id) : null;
        await writeColor(
          tx,
          current,
          mergeRecipe(input, current),
          id,
          auth.userId,
          new Date().toISOString(),
        );
        return { id };
      },
    ),
  );
}

export function deleteColorRecipe(
  db: Database,
  auth: AuthContext,
  input: ColorRecipeDelete,
) {
  return businessTransaction(db, auth, "masters.manage", async (tx) => {
    const current = await lockColor(tx, input.colorId);
    const recipe = current.recipes.find((row) => row.id === input.recipeId);
    if (!recipe) throw new RegisterError("not_found", 404);
    if (recipe.version !== input.version)
      throw new RegisterError("operation_revision_changed");
    const now = new Date().toISOString();
    await writeColor(
      tx,
      current,
      {
        ...current,
        recipes: current.recipes.filter((row) => row.id !== recipe.id),
      },
      current.id,
      auth.userId,
      now,
    );
    await tx.insert(operationRecords).values({
      id: crypto.randomUUID(),
      kind: "color_recipe",
      date: now.slice(0, 10),
      updatedAt: now,
      deletedAt: now,
      data: JSON.stringify({
        colorId: current.id,
        shadeName: current.name,
        recipe,
      }),
    });
  });
}

export function restoreColorRecipe(
  db: Database,
  auth: AuthContext,
  id: string,
) {
  return businessTransaction(
    db,
    auth,
    ["masters.manage", "history.restore"],
    async (tx) => {
      const [row] = await tx
        .select()
        .from(operationRecords)
        .where(
          and(
            eq(operationRecords.id, id),
            eq(operationRecords.kind, "color_recipe"),
          ),
        )
        .limit(1)
        .for("update");
      if (!row?.deletedAt || row.deletedAt <= historyCutoff())
        throw new RegisterError("not_found", 404);
      const { colorId, recipe } = removedRecipeSchema.parse(
        JSON.parse(row.data),
      );
      const color = await lockColor(tx, colorId);
      const fields = mergeRecipe(
        {
          colorId,
          recipe,
          expectedVersion: null,
          shadeName: color.name,
          shadeCode: color.code,
          isDark: color.isDark,
        },
        color,
      );
      await writeColor(
        tx,
        color,
        fields,
        colorId,
        auth.userId,
        new Date().toISOString(),
      );
      await tx.delete(operationRecords).where(eq(operationRecords.id, id));
    },
  );
}

export function recipeBinItem(row: {
  id: string;
  deletedAt: string | null;
  data: string;
  companyName: string | null;
}): RecycleItem | null {
  if (!row.deletedAt) return null;
  const { shadeName, recipe } = removedRecipeSchema.parse(JSON.parse(row.data));
  return {
    entity: "color_recipe",
    id: row.id,
    title: shadeName + " · " + recipe.yarnName,
    description: "Removed " + fmtDay(row.deletedAt),
    companyName: row.companyName,
    deletedAt: row.deletedAt,
    purgeAt: new Date(
      Date.parse(row.deletedAt) + (Date.now() - Date.parse(historyCutoff())),
    ).toISOString(),
  };
}
