import { Hono } from "hono";
import { object, string } from "zod";
import { colorRecipeInputSchema } from "@kataria-syntex/shared/color-recipes";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readJson } from "../lib/validate";
import {
  ColorRecipeError,
  createColorRecipe,
  deleteColorRecipe,
  listColorRecipes,
  updateColorRecipe,
} from "../modules/color-recipes";
import type { AuthEnv } from "./auth-shared";

const idParamsSchema = object({ id: string().trim().min(1).max(36) });

export const colorRecipesRoute = new Hono<AuthEnv>();
colorRecipesRoute.use("*", requireAuth);
// Reading needs View stock or Manage masters; every write needs Manage masters.
colorRecipesRoute.use("*", requireWorkPermission("masters.manage"));
colorRecipesRoute.onError((error, c) => {
  if (error instanceof ColorRecipeError)
    return apiError(c, error.code, error.status);
  throw error;
});

/** Recipes sort by denier, then the joined color name and id. */
colorRecipesRoute.get("/", async (c) => {
  return c.json({ items: await listColorRecipes(getDb(c.env)) });
});

colorRecipesRoute.post("/", async (c) => {
  const body = await readJson(c.req, colorRecipeInputSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  return c.json(
    { item: await createColorRecipe(getDb(c.env), c.get("auth"), body) },
    201,
  );
});

colorRecipesRoute.put("/:id", async (c) => {
  const params = idParamsSchema.safeParse(c.req.param());
  const body = await readJson(c.req, colorRecipeInputSchema);
  if (!params.success || !body) return apiError(c, "invalid_request", 400);
  return c.json({
    item: await updateColorRecipe(
      getDb(c.env),
      c.get("auth"),
      params.data.id,
      body,
    ),
  });
});

colorRecipesRoute.delete("/:id", async (c) => {
  const params = idParamsSchema.safeParse(c.req.param());
  if (!params.success) return apiError(c, "invalid_request", 400);
  await deleteColorRecipe(getDb(c.env), c.get("auth"), params.data.id);
  return c.body(null, 204);
});
