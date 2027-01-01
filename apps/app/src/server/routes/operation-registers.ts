import { Hono, type Context } from "hono";
import { coerce, iso, object } from "zod";
import {
  challanDraftSaveSchema,
  challanRegisterCriteriaSchema,
  challanSaveSchema,
  challanTypeSaveSchema,
  operationCursorSchema,
  operationDeleteSchema,
  operationIdSchema,
  operationRequestResultSchema,
  typedChallanNumberSchema,
} from "@kataria-syntex/shared/challan";
import { stockOperationReferenceSchema } from "@kataria-syntex/shared/stock-operation";
import {
  isFixedChallan,
  type OperationKind,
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
  getChallanDetail,
  listChallans,
  saveChallan,
} from "../modules/operation-records";
import {
  deleteChallanDraft,
  getChallanDraft,
  listChallanDrafts,
  saveChallanDraft,
} from "../modules/challan-drafts";
import {
  deleteChallanType,
  listChallanTypes,
  saveChallanType,
} from "../modules/challan-types";
import { checkChallanNumber } from "../modules/challan-numbers";
import { RegisterError } from "../modules/operation-register-rules";
import type { AuthEnv } from "./auth-shared";

const companyQuery = object({ company: operationIdSchema });
const datedCompanyQuery = companyQuery.extend({
  date: iso.date().optional(),
});

const numberQuery = companyQuery.extend({
  date: iso.date(),
  number: coerce.number().pipe(typedChallanNumberSchema.shape.number),
  record: operationIdSchema.optional(),
});

export function registerRoute() {
  const route = new Hono<AuthEnv>();
  route.use("*", requireAuth);
  route.onError((error, c) => {
    if (error instanceof RegisterError) {
      return apiError(c, error.code, error.status, error.detail);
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
  // One list for every challan. A job work challan belongs to Job work, so it
  // shows only to someone who may see that area.
  route.get("/", requireView("challans", "job_work"), async (c) => {
    const query = challanRegisterCriteriaSchema.safeParse(c.req.query());
    if (!query.success) return apiError(c, "invalid_request", 400);
    const auth = c.get("auth");
    const kinds: OperationKind[] = [
      ...(canView(auth, "challans") ? (["challan"] as const) : []),
      ...(canView(auth, "job_work") ? (["job_work"] as const) : []),
    ];
    const scope = await registerScope(auth, "operation:challan", {
      ...query.data,
      kinds,
    });
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      operationCursorSchema,
    );
    if (cursor === null) return apiError(c, "invalid_request", 400);
    return c.json(
      await listChallans(getDb(c.env), kinds, query.data, scope, cursor),
    );
  });
  route.get("/types", requireView("challans", "job_work"), async (c) => {
    const query = datedCompanyQuery.safeParse(c.req.query());
    if (!query.success) return apiError(c, "invalid_request", 400);
    const types = await listChallanTypes(
      getDb(c.env),
      query.data.company,
      query.data.date,
    );
    return c.json({
      types: canView(c.get("auth"), "challans")
        ? types
        : types.filter((type) => type.challanType === "job_work"),
    });
  });
  // Only someone who can make or change a challan of this type may ask.
  route.get(
    "/types/:id/number",
    requireAccess(
      (user) => canEdit(user, "challans") || canEdit(user, "job_work"),
    ),
    async (c) => {
      const id = operationIdSchema.safeParse(c.req.param("id"));
      const query = numberQuery.safeParse(c.req.query());
      if (!id.success || !query.success)
        return apiError(c, "invalid_request", 400);
      const auth = c.get("auth");
      const { company, date, number, record } = query.data;
      return c.json(
        await checkChallanNumber(
          getDb(c.env),
          company,
          id.data,
          { date, number, record: record ?? null },
          (challanType) =>
            canEdit(auth, challanType === "job_work" ? "job_work" : "challans"),
        ),
      );
    },
  );
  // A PUT edits one. A POST adds a custom challan, or sets a fixed one up: that
  // is asked while making a challan, so whoever may make that kind can answer.
  route.on(
    ["POST", "PUT"],
    ["/types", "/types/:id"],
    requireAccess(
      (user) => canEdit(user, "challans") || canEdit(user, "job_work"),
    ),
    async (c) => {
      const id = operationIdSchema
        .nullable()
        .safeParse(c.req.param("id") ?? null);
      const body = await readJson(c.req, challanTypeSaveSchema);
      const first = c.req.method === "POST";
      const auth = c.get("auth");
      if (!canEdit(auth, "challans") && !(first && id.data === "job_work"))
        return apiError(c, "forbidden", 403);
      if (
        !id.success ||
        !body ||
        (first ? id.data !== null && !isFixedChallan(id.data) : !id.data)
      )
        return apiError(c, "invalid_request", 400);
      return c.json(
        await saveChallanType(getDb(c.env), auth, body, id.data, first),
        first ? 201 : 200,
      );
    },
  );
  route.delete("/types/:id", requireDelete("challans"), async (c) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    if (!id.success || !query.success)
      return apiError(c, "invalid_request", 400);
    await deleteChallanType(
      getDb(c.env),
      c.get("auth"),
      query.data.company,
      id.data,
    );
    return c.body(null, 204);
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
  const saveDraft = async (c: Context<AuthEnv>) => {
    const reference = readStockOperationReference(c.req.raw.headers);
    const id = operationIdSchema
      .nullable()
      .safeParse(c.req.param("id") ?? null);
    const query = companyQuery.safeParse(c.req.query());
    const body = await readJson(c.req, challanDraftSaveSchema);
    if (!id.success || !query.success || !body)
      return apiError(c, "invalid_request", 400);
    const draft = await saveChallanDraft(
      getDb(c.env),
      c.get("auth"),
      id.data,
      body,
      query.data.company,
      reference,
    );
    return c.json({ id: draft.id, draft }, id.data ? 200 : 201);
  };
  route.post("/drafts", draftEditor, saveDraft);
  route.put("/drafts/:id", draftEditor, saveDraft);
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
      await getChallanDetail(getDb(c.env), query.data.company, id.data),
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
        await saveChallan(
          getDb(c.env),
          c.get("auth"),
          input,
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
      query.data.company,
      id.data,
      input.revision,
    );
    return c.body(null, 204);
  });
  return route;
}
