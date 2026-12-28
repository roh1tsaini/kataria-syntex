import { Hono } from "hono";
import { iso, object } from "zod";
import {
  challanDraftSaveSchema,
  challanRegisterCriteriaSchema,
  challanSaveSchema,
  challanSeriesSettingsSaveSchema,
  operationCursorSchema,
  operationDeleteSchema,
  operationIdSchema,
  operationRequestResultSchema,
} from "@kataria-syntex/shared/challan";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import {
  JOB_WORK_SERIES,
  type ChallanRegisterCriteria,
} from "@kataria-syntex/shared/challan-core";
import {
  canEdit,
  canView,
  type AccessArea,
} from "@kataria-syntex/shared/access";
import {
  requireAccess,
  requireDelete,
  requireEdit,
  requireView,
} from "../auth/access";
import { businessTransaction } from "../auth/permissions";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readScopedCursor, registerScope } from "../lib/register-read";
import {
  getStockOperation,
  isExpiredIntentResolutionWindow,
  OperationError,
  resolveStockOperationLookup,
} from "../lib/stock-operation";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { readJson } from "../lib/validate";
import {
  changeOperationDeletion,
  getOperationRecordDetail,
  listChallanSeriesSettings,
  listOperationRecords,
  saveChallanSeriesSettings,
  saveOperationRecord,
} from "../modules/operation-records";
import {
  createChallanDraft,
  deleteChallanDraft,
  getChallanDraft,
  listChallanDrafts,
  updateChallanDraft,
} from "../modules/challan-drafts";
import { RegisterError } from "../modules/operation-register-rules";
import type { AuthEnv } from "./auth-shared";

const companyQuery = object({ company: operationIdSchema });
const datedCompanyQuery = companyQuery.extend({
  date: iso.date().optional(),
});

export function registerRoute() {
  const route = new Hono<AuthEnv>();
  route.use("*", requireAuth);
  route.onError((error, c) => {
    if (error instanceof RegisterError) {
      return apiError(c, error.code, error.status);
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
  scope: string,
  area: AccessArea,
) {
  route.get("/operations/:id", requireView(area), async (c) => {
    const parsed = stockOperationReferenceSchema.safeParse({
      id: c.req.param("id"),
      createdAt: c.req.query("createdAt"),
    });
    if (!parsed.success) return apiError(c, "invalid_request", 400);
    const { id, createdAt } = parsed.data;
    const db = getDb(c.env);
    const auth = c.get("auth");
    const found = isExpiredIntentResolutionWindow(createdAt)
      ? await businessTransaction(db, auth, (tx) =>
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
  });
}

export function operationRegisterRoute() {
  const route = registerRoute();
  // A draft belongs to the area of the record it will become, so these routes
  // admit either area and the draft's own kind decides inside.
  const draftViewer = requireView("challans", "job_work");
  const draftEditor = requireAccess(
    (user) => canEdit(user, "challans") || canEdit(user, "job_work"),
  );
  registerSaveLookup(route, "challan.save", "challans");
  route.get("/", requireView("challans"), async (c) => {
    const query = challanRegisterCriteriaSchema.safeParse(c.req.query());
    if (!query.success) return apiError(c, "invalid_request", 400);
    const scope = await registerScope(
      c.get("auth"),
      "operation:challan",
      query.data,
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      operationCursorSchema,
    );
    if (cursor === null) return apiError(c, "invalid_request", 400);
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
  // Job Work Challans print the terms of their own series.
  route.get(
    "/series-settings",
    requireView("challans", "job_work"),
    async (c) => {
      const query = datedCompanyQuery.safeParse(c.req.query());
      if (!query.success) return apiError(c, "invalid_request", 400);
      const settings = await listChallanSeriesSettings(
        getDb(c.env),
        query.data.company,
        query.data.date,
      );
      return c.json({
        settings: canView(c.get("auth"), "challans")
          ? settings
          : settings.filter((item) => item.series === JOB_WORK_SERIES.send),
      });
    },
  );
  route.put("/series-settings", requireEdit("challans"), async (c) => {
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
  route.get("/drafts", draftViewer, async (c) => {
    const query = companyQuery.safeParse(c.req.query());
    const kindQuery = c.req.query("kind");
    if (
      !query.success ||
      (kindQuery !== undefined &&
        kindQuery !== "challan" &&
        kindQuery !== "job_work")
    ) {
      return apiError(c, "invalid_request", 400);
    }
    return c.json({
      drafts: await listChallanDrafts(
        getDb(c.env),
        c.get("auth"),
        query.data.company,
        kindQuery,
      ),
    });
  });
  route.get("/drafts/:id", draftViewer, async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success) {
      return apiError(c, "invalid_request", 400);
    }
    return c.json({
      draft: await getChallanDraft(
        getDb(c.env),
        c.get("auth"),
        query.data.company,
        id.data,
      ),
    });
  });
  route.post("/drafts", draftEditor, async (c) => {
    const query = companyQuery.safeParse(c.req.query());
    const body = await readJson(c.req, challanDraftSaveSchema);
    if (!query.success || !body) return apiError(c, "invalid_request", 400);
    const draft = await createChallanDraft(
      getDb(c.env),
      c.get("auth"),
      body,
      query.data.company,
    );
    return c.json({ id: draft.id, draft }, 201);
  });
  route.put("/drafts/:id", draftEditor, async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    const body = await readJson(c.req, challanDraftSaveSchema);
    if (!id.success || !query.success || !body)
      return apiError(c, "invalid_request", 400);
    const draft = await updateChallanDraft(
      getDb(c.env),
      c.get("auth"),
      id.data,
      body,
      query.data.company,
    );
    return c.json({ id: draft.id, draft });
  });
  // A draft is unfinished work, not a saved record: Edit is enough to discard it.
  route.delete("/drafts/:id", draftEditor, async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success) {
      return apiError(c, "invalid_request", 400);
    }
    await deleteChallanDraft(
      getDb(c.env),
      c.get("auth"),
      id.data,
      query.data.company,
    );
    return c.body(null, 204);
  });
  route.get("/:id", requireView("challans"), async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success) {
      return apiError(c, "invalid_request", 400);
    }
    return c.json(
      await getOperationRecordDetail(
        getDb(c.env),
        "challan",
        query.data.company,
        id.data,
      ),
    );
  });
  route.on(
    ["POST", "PUT"],
    ["/", "/:id"],
    requireEdit("challans"),
    async (c) => {
      const id = operationIdSchema
        .nullable()
        .safeParse(c.req.param("id") ?? null);
      if (!id.success || (c.req.method === "POST") !== (id.data === null)) {
        return apiError(c, "invalid_request", 400);
      }
      const reference = readStockOperationReference(c.req.raw.headers);
      const input = await readJson(c.req, challanSaveSchema);
      if (!input) return apiError(c, "invalid_request", 400);
      return c.json(
        await saveOperationRecord(
          getDb(c.env),
          c.get("auth"),
          { kind: "challan", input },
          id.data,
          reference,
        ),
        id.data ? 200 : 201,
      );
    },
  );
  route.delete("/:id", requireDelete("challans"), async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    const input = await readJson(c.req, operationDeleteSchema);
    if (!id.success || !query.success || !input) {
      return apiError(c, "invalid_request", 400);
    }
    await changeOperationDeletion(
      getDb(c.env),
      c.get("auth"),
      "challan",
      id.data,
      {
        revision: input.revision,
        company: query.data.company,
      },
    );
    return c.body(null, 204);
  });
  return route;
}
