import { Hono } from "hono";
import { coerce, iso, object, string, uuid } from "zod";
import { ORDER_CREATE_OPERATION_SCOPE } from "@kataria-syntex/shared/orders-core";
import {
  orderCreateInputSchema,
  orderDeleteInputSchema,
  orderRegisterCursorValue,
  orderRegisterQuerySchema,
  orderSaveResultSchema,
  orderStatusActionSchema,
  orderUpdateInputSchema,
} from "@kataria-syntex/shared/orders";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { HistoryError } from "../lib/history";
import { getStockOperation, OperationError } from "../lib/stock-operation";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { readJson } from "../lib/validate";
import {
  checkDuplicateOrders,
  getOrder,
  listOrderOptions,
  listOrders,
  OrderError,
} from "../modules/orders";
import {
  changeOrderStatus,
  createOrder,
  deleteOrder,
  getOrderHistory,
  restoreOrderVersion,
  updateOrder,
} from "../modules/orders-actions";
import type { AuthEnv } from "./auth-shared";

const idSchema = string().trim().min(1).max(36);
const companyQuery = object({ company: idSchema });
const duplicateQuerySchema = object({
  company: idSchema,
  partyId: idSchema,
  date: iso.date(),
  exclude: idSchema.optional(),
});
const revisionSchema = coerce.number().int().positive().safe();

export const ordersRoute = new Hono<AuthEnv>();
ordersRoute.use("*", requireAuth);
ordersRoute.onError((error, c) => {
  if (
    error instanceof OrderError &&
    (error.status === 400 ||
      error.status === 401 ||
      error.status === 403 ||
      error.status === 404 ||
      error.status === 409 ||
      error.status === 426 ||
      error.status === 429 ||
      error.status === 500 ||
      error.status === 502)
  )
    return apiError(
      c,
      error.code,
      error.status,
      error.field ? { field: error.field } : undefined,
    );
  if (error instanceof HistoryError)
    return c.json({ error: error.code }, error.status);
  if (error instanceof OperationError) {
    if (error.code === "operation_invalid")
      return apiError(c, "invalid_request", 400);
    if (error.code === "operation_conflict")
      return apiError(c, "operation_conflict", 409);
    if (error.code === "operation_expired")
      return apiError(c, "operation_expired", 409);
    return apiError(c, "internal_server_error", 500);
  }
  throw error;
});
ordersRoute.get("/", async (c) => {
  const query = orderRegisterQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const { company, party, beforeValue, ...rest } = query.data;
  const cursorValue = orderRegisterCursorValue(rest.sort, beforeValue);
  return c.json(
    await listOrders(getDb(c.env), {
      companyId: company,
      partyId: party,
      beforeValue: cursorValue?.value,
      ...rest,
    }),
  );
});
ordersRoute.get("/options", async (c) => {
  const query = orderRegisterQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const { company, party, beforeValue, ...rest } = query.data;
  const cursorValue = orderRegisterCursorValue(rest.sort, beforeValue);
  return c.json(
    await listOrderOptions(getDb(c.env), {
      companyId: company,
      partyId: party,
      beforeValue: cursorValue?.value,
      ...rest,
    }),
  );
});
ordersRoute.get("/duplicate-check", async (c) => {
  const query = duplicateQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const { company, ...rest } = query.data;
  return c.json({
    matches: await checkDuplicateOrders(getDb(c.env), {
      companyId: company,
      ...rest,
    }),
  });
});
ordersRoute.get("/operations/:id", async (c) => {
  const id = c.req.param("id");
  if (!uuid().safeParse(id).success || id !== id.toLowerCase())
    return apiError(c, "invalid_request", 400);
  const found = await getStockOperation(getDb(c.env), c.get("auth").userId, id);
  if (
    found.status === "unknown" ||
    found.scope !== ORDER_CREATE_OPERATION_SCOPE
  )
    return c.json({ status: "unknown" });
  const parsed = orderSaveResultSchema.safeParse(found.result);
  if (!parsed.success) throw new OperationError("operation_corrupt", 500);
  return c.json({
    status: "committed",
    scope: found.scope,
    createdAt: found.createdAt,
    result: parsed.data,
  });
});
ordersRoute.get("/:id", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  // The detail read always scopes to one company, like the register list;
  // an unscoped id read would reach across firms.
  const query = object({ company: idSchema }).safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request", 400);
  return c.json(await getOrder(getDb(c.env), id.data, query.data.company));
});
ordersRoute.post("/", async (c) => {
  const operation = readStockOperationReference(c.req.raw.headers);
  const body = await readJson(c.req, orderCreateInputSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  return c.json(
    await createOrder(getDb(c.env), c.get("auth"), body, operation),
    201,
  );
});
ordersRoute.put("/:id", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  const body = await readJson(c.req, orderUpdateInputSchema);
  if (!id.success || !query.success || !body)
    return apiError(c, "invalid_request", 400);
  return c.json(
    await updateOrder(
      getDb(c.env),
      c.get("auth"),
      query.data.company,
      id.data,
      body,
    ),
  );
});
ordersRoute.post("/:id/status", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  const body = await readJson(c.req, orderStatusActionSchema);
  if (!id.success || !query.success || !body)
    return apiError(c, "invalid_request", 400);
  return c.json(
    await changeOrderStatus(
      getDb(c.env),
      c.get("auth"),
      query.data.company,
      id.data,
      body,
    ),
  );
});
ordersRoute.delete("/:id", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  const queryRevision = c.req.query("revision");
  const revision =
    queryRevision === undefined
      ? (await readJson(c.req, orderDeleteInputSchema))?.revision
      : revisionSchema.safeParse(queryRevision);
  const value =
    typeof revision === "number"
      ? revision
      : revision?.success
        ? revision.data
        : undefined;
  if (!id.success || !query.success || value === undefined)
    return apiError(c, "invalid_request", 400);
  await deleteOrder(
    getDb(c.env),
    c.get("auth"),
    query.data.company,
    id.data,
    value,
  );
  return c.body(null, 204);
});
ordersRoute.get("/:id/history", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request", 400);
  return c.json(
    await getOrderHistory(getDb(c.env), query.data.company, id.data),
  );
});
ordersRoute.post("/:id/versions/:version/restore", async (c) => {
  const params = object({ id: idSchema, version: revisionSchema }).safeParse(
    c.req.param(),
  );
  const query = companyQuery.safeParse(c.req.query());
  if (!params.success || !query.success)
    return apiError(c, "invalid_request", 400);
  return c.json(
    await restoreOrderVersion(
      getDb(c.env),
      c.get("auth"),
      query.data.company,
      params.data.id,
      params.data.version,
    ),
  );
});
