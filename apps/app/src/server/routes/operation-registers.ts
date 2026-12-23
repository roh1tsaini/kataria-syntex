import { Hono } from "hono";
import { coerce, iso, object, string } from "zod";
import {
  challanDraftSaveSchema,
  draftToChallanFields,
  draftToJobWorkSendFields,
  jobWorkSendSaveSchema,
  challanRegisterCriteriaSchema,
  challanSaveSchema,
  challanSeriesSchema,
  challanSeriesSettingsSaveSchema,
  operationCursorSchema,
  operationDeleteSchema,
  operationIdSchema,
  operationRequestResultSchema,
} from "@kataria-syntex/shared/packing-challan";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import type { ChallanRegisterCriteria } from "@kataria-syntex/shared/packing-challan-core";
import { businessTransaction } from "../auth/permissions";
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
  createChallanDraft,
  deleteChallanDraft,
  getChallanDraft,
  listChallanDrafts,
  updateChallanDraft,
} from "../modules/challan-drafts";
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

export function registerRoute() {
  const route = new Hono<AuthEnv>();
  route.use("*", requireAuth);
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

export function registerSaveLookup(route: Hono<AuthEnv>, scope: string) {
  route.get("/operations/:id", async (c) => {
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

export function operationRegisterRoute(kind: "challan") {
  const route = registerRoute();
  registerSaveLookup(route, `${kind}.save`);
  route.get("/", async (c) => {
    const query = challanRegisterCriteriaSchema.safeParse(c.req.query());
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
        query.data.recordId,
        query.data.q,
      ),
    });
  });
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
  route.get("/drafts", async (c) => {
    const query = companyQuery.safeParse(c.req.query());
    const kindQuery = c.req.query("kind");
    if (
      !query.success ||
      (kindQuery !== undefined &&
        kindQuery !== "challan" &&
        kindQuery !== "job_work_send")
    ) {
      return apiError(c, "invalid_request", 400);
    }
    return c.json({
      drafts: await listChallanDrafts(
        getDb(c.env),
        query.data.company,
        kindQuery,
      ),
    });
  });
  route.get("/drafts/:id", async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success) {
      return apiError(c, "invalid_request", 400);
    }
    return c.json({
      draft: await getChallanDraft(getDb(c.env), query.data.company, id.data),
    });
  });
  route.post("/drafts", async (c) => {
    const body = await readJson(c.req, challanDraftSaveSchema);
    if (!body) return apiError(c, "invalid_request", 400);
    const draft = await createChallanDraft(
      getDb(c.env),
      c.get("auth"),
      body,
      c.req.query("company"),
    );
    return c.json({ id: draft.id, draft }, 201);
  });
  route.put("/drafts/:id", async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const body = await readJson(c.req, challanDraftSaveSchema);
    if (!id.success || !body) return apiError(c, "invalid_request", 400);
    const draft = await updateChallanDraft(
      getDb(c.env),
      c.get("auth"),
      id.data,
      body,
      c.req.query("company"),
    );
    return c.json({ id: draft.id, draft });
  });
  route.delete("/drafts/:id", async (c) => {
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
  route.post("/drafts/:id/convert", async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success) {
      return apiError(c, "invalid_request", 400);
    }
    const db = getDb(c.env);
    const draft = await getChallanDraft(db, query.data.company, id.data);
    const reference = readStockOperationReference(c.req.raw.headers);
    if (draft.challanType === "job_work_send") {
      const input = jobWorkSendSaveSchema.safeParse({
        revision: null,
        reason: "",
        draftId: draft.id,
        fields: draftToJobWorkSendFields(draft),
      });
      if (!input.success) return apiError(c, "invalid_request", 400);
      return c.json(
        await saveOperationRecord(
          db,
          c.get("auth"),
          { kind: "job_work_send", input: input.data },
          null,
          reference,
        ),
        201,
      );
    }
    const input = challanSaveSchema.safeParse({
      revision: null,
      reason: "",
      draftId: draft.id,
      fields: draftToChallanFields(draft),
    });
    if (!input.success) return apiError(c, "invalid_request", 400);
    return c.json(
      await saveOperationRecord(
        db,
        c.get("auth"),
        { kind: "challan", input: input.data },
        null,
        reference,
      ),
      201,
    );
  });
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
    const input = await readJson(c.req, challanSaveSchema);
    if (!input) return apiError(c, "invalid_request", 400);
    return c.json(
      await saveOperationRecord(
        getDb(c.env),
        c.get("auth"),
        { kind, input },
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
