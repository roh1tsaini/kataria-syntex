import { Hono } from "hono";
import { coerce, iso, object, string } from "zod";
import {
  challanRegisterCriteriaSchema,
  challanSaveSchema,
  challanSeriesSchema,
  challanSeriesSettingsSaveSchema,
  operationCursorSchema,
  operationDeleteSchema,
  operationIdSchema,
  operationRequestResultSchema,
  packingRegisterCriteriaSchema,
  packingSaveSchema,
} from "@kataria-syntex/shared/packing-challan";
import {
  colorRecipeDeleteSchema,
  colorRecipeSaveSchema,
} from "@kataria-syntex/shared/color-recipe-save";
import { operationPermissions } from "@kataria-syntex/shared/packing-challan-core";
import { sharedChallanUrl } from "@kataria-syntex/shared/shared-documents";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import type {
  ChallanRegisterCriteria,
  PackingRegisterCriteria,
} from "@kataria-syntex/shared/packing-challan-core";
import {
  businessTransaction,
  requireWorkPermission,
} from "../auth/permissions";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { HistoryError } from "../lib/history";
import { readScopedCursor, registerScope } from "../lib/register-read";
import {
  getStockOperation,
  isExpiredIntentResolutionWindow,
  OperationError,
  resolveStockOperationLookup,
} from "../lib/stock-operation";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { readJson } from "../lib/validate";
import { deleteColorRecipe, saveColorRecipe } from "../modules/color-recipes";
import {
  changeOperationDeletion,
  getOperationRecordDetail,
  listChallanSeriesSettings,
  listOperationRecords,
  nextOperationNumber,
  operationHistory,
  restoreOperationVersion,
  saveChallanSeriesSettings,
  saveOperationRecord,
} from "../modules/operation-records";
import {
  getOrCreateOperationChallanLink,
  revokeOperationChallanLink,
} from "../modules/shared-documents";
import { RegisterError } from "../modules/operation-register-rules";
import { operationStock } from "../modules/operation-stock";
import type { AuthEnv } from "./auth-shared";

const companyQuery = object({ company: operationIdSchema });
const datedCompanyQuery = companyQuery.extend({
  date: iso.date().optional(),
});
const numberQuery = datedCompanyQuery.extend({ series: challanSeriesSchema });
const stockQuery = companyQuery.extend({
  recordId: operationIdSchema.optional(),
  q: string().trim().max(200).optional(),
});

export function registerRoute(
  permission: (typeof operationPermissions)[keyof typeof operationPermissions],
) {
  const route = new Hono<AuthEnv>();
  route.use("*", requireAuth);
  route.use("*", requireWorkPermission(permission));
  route.onError((error, c) => {
    if (error instanceof RegisterError) {
      return apiError(c, error.code, error.status);
    }
    if (error instanceof HistoryError) {
      return c.json({ error: error.code }, error.status);
    }
    if (error instanceof OperationError) {
      if (error.code === "operation_invalid") {
        return apiError(c, "invalid_request", 400);
      }
      if (error.code === "operation_corrupt") {
        return apiError(c, "internal_server_error", 500);
      }
      return apiError(c, error.code, 409);
    }
    throw error;
  });
  return route;
}

export function registerSaveLookup(
  route: Hono<AuthEnv>,
  permission: (typeof operationPermissions)[keyof typeof operationPermissions],
  scope: string,
) {
  route.get(
    "/operations/:id",
    requireWorkPermission(permission, { readOnly: true }),
    async (c) => {
      const parsed = stockOperationReferenceSchema.safeParse({
        id: c.req.param("id"),
        createdAt: c.req.query("createdAt"),
      });
      if (!parsed.success) return apiError(c, "invalid_request", 400);
      const { id, createdAt } = parsed.data;
      const db = getDb(c.env);
      const auth = c.get("auth");
      const found = isExpiredIntentResolutionWindow(createdAt)
        ? await businessTransaction(db, auth, permission, (tx) =>
            resolveStockOperationLookup(tx, auth.userId, id, createdAt),
          )
        : await getStockOperation(db, auth.userId, id);
      if (found.status === "not_saved") return c.json({ status: "not_saved" });
      if (
        found.status !== "committed" ||
        found.scope !== scope ||
        found.createdAt !== createdAt
      )
        return c.json({ status: "unknown" });
      const result = operationRequestResultSchema.safeParse(found.result);
      if (!result.success) throw new OperationError("operation_corrupt", 500);
      return c.json({ status: "committed", result: result.data });
    },
  );
}

export function operationRegisterRoute(kind: "packing" | "challan") {
  const route = registerRoute(operationPermissions[kind]);
  registerSaveLookup(route, operationPermissions[kind], `${kind}.save`);
  route.get("/", async (c) => {
    const criteriaSchema =
      kind === "packing"
        ? packingRegisterCriteriaSchema
        : challanRegisterCriteriaSchema;
    const query = criteriaSchema.safeParse(c.req.query());
    if (!query.success) return apiError(c, "invalid_request", 400);
    const scope = await registerScope(
      c.get("auth"),
      `operation:${kind}`,
      query.data,
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      operationCursorSchema,
    );
    if (cursor === null) return apiError(c, "invalid_request", 400);
    if (kind === "packing") {
      return c.json(
        await listOperationRecords(
          getDb(c.env),
          "packing",
          query.data as PackingRegisterCriteria,
          scope,
          cursor,
        ),
      );
    }
    return c.json(
      await listOperationRecords(
        getDb(c.env),
        "challan",
        query.data as ChallanRegisterCriteria,
        scope,
        cursor,
      ),
    );
  });
  route.get("/stock", async (c) => {
    const query = stockQuery.safeParse(c.req.query());
    if (!query.success) return apiError(c, "invalid_request", 400);
    return c.json({
      stock: await operationStock(
        getDb(c.env),
        query.data.company,
        kind === "packing",
        query.data.recordId,
        query.data.q,
      ),
    });
  });
  if (kind === "challan") {
    route.get("/next-number", async (c) => {
      const query = numberQuery.safeParse(c.req.query());
      if (!query.success) return apiError(c, "invalid_request", 400);
      return c.json({
        number: await nextOperationNumber(
          getDb(c.env),
          query.data.company,
          query.data.series,
          query.data.date,
        ),
      });
    });
    route.get("/series-settings", async (c) => {
      const query = datedCompanyQuery.safeParse(c.req.query());
      if (!query.success) return apiError(c, "invalid_request", 400);
      return c.json({
        settings: await listChallanSeriesSettings(
          getDb(c.env),
          query.data.company,
          query.data.date,
        ),
      });
    });
    route.put("/series-settings", async (c) => {
      const body = await readJson(c.req, challanSeriesSettingsSaveSchema);
      if (!body) return apiError(c, "invalid_request", 400);
      return c.json({
        settings: await saveChallanSeriesSettings(
          getDb(c.env),
          c.get("auth"),
          body,
        ),
      });
    });
    route.post("/:id/share-link", async (c) => {
      const id = operationIdSchema.safeParse(c.req.param("id"));
      if (!id.success) return apiError(c, "invalid_request", 400);
      const code = await getOrCreateOperationChallanLink(
        getDb(c.env),
        c.get("auth"),
        id.data,
      );
      return c.json({ url: sharedChallanUrl(code) });
    });
    route.delete("/:id/share-link", async (c) => {
      const id = operationIdSchema.safeParse(c.req.param("id"));
      if (!id.success) return apiError(c, "invalid_request", 400);
      await revokeOperationChallanLink(getDb(c.env), c.get("auth"), id.data);
      return c.json({ ok: true });
    });
  }
  route.get("/:id/history", async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success) {
      return apiError(c, "invalid_request", 400);
    }
    return c.json({
      versions: await operationHistory(
        getDb(c.env),
        kind,
        query.data.company,
        id.data,
      ),
    });
  });
  route.post("/:id/versions/:version/restore", async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    const version = coerce
      .number()
      .int()
      .positive()
      .max(2_147_483_647)
      .safeParse(c.req.param("version"));
    if (!id.success || !query.success || !version.success) {
      return apiError(c, "invalid_request", 400);
    }
    return c.json(
      await restoreOperationVersion(
        getDb(c.env),
        c.get("auth"),
        kind,
        query.data.company,
        id.data,
        version.data,
      ),
    );
  });
  route.get("/:id", async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success) {
      return apiError(c, "invalid_request", 400);
    }
    return c.json(
      await getOperationRecordDetail(
        getDb(c.env),
        kind,
        query.data.company,
        id.data,
      ),
    );
  });
  route.on(["POST", "PUT"], ["/", "/:id"], async (c) => {
    const id = operationIdSchema
      .nullable()
      .safeParse(c.req.param("id") ?? null);
    if (!id.success || (c.req.method === "POST") !== (id.data === null)) {
      return apiError(c, "invalid_request", 400);
    }
    const reference = readStockOperationReference(c.req.raw.headers);
    const save =
      kind === "packing"
        ? { kind, input: await readJson(c.req, packingSaveSchema) }
        : { kind, input: await readJson(c.req, challanSaveSchema) };
    if (!save.input) return apiError(c, "invalid_request", 400);
    return c.json(
      await saveOperationRecord(
        getDb(c.env),
        c.get("auth"),
        save.kind === "packing"
          ? { kind: save.kind, input: save.input }
          : { kind: save.kind, input: save.input },
        id.data,
        reference,
      ),
      id.data ? 200 : 201,
    );
  });
  route.delete("/:id", async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    const input = await readJson(c.req, operationDeleteSchema);
    if (!id.success || !query.success || !input) {
      return apiError(c, "invalid_request", 400);
    }
    await changeOperationDeletion(getDb(c.env), c.get("auth"), kind, id.data, {
      revision: input.revision,
      company: query.data.company,
    });
    return c.body(null, 204);
  });
  return route;
}

export const colorRecipesRoute = registerRoute("masters.manage");
registerSaveLookup(colorRecipesRoute, "masters.manage", "color-recipe.save");
colorRecipesRoute.post("/", async (c) => {
  const reference = readStockOperationReference(c.req.raw.headers);
  const input = await readJson(c.req, colorRecipeSaveSchema);
  if (!input) return apiError(c, "invalid_request", 400);
  return c.json(
    await saveColorRecipe(getDb(c.env), c.get("auth"), input, reference),
  );
});
colorRecipesRoute.delete("/", async (c) => {
  const input = await readJson(c.req, colorRecipeDeleteSchema);
  if (!input) return apiError(c, "invalid_request", 400);
  await deleteColorRecipe(getDb(c.env), c.get("auth"), input);
  return c.body(null, 204);
});
