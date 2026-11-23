import { Hono } from "hono";
import { z } from "zod";
import {
  canWork,
  ORDER_CREATE_OPERATION_SCOPE,
  orderCreateInputSchema,
  orderDeleteInputSchema,
  orderSaveResultSchema,
  orderStatusActionSchema,
  orderStatusSchema,
  orderUpdateInputSchema,
} from "@kataria-syntex/shared";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { HistoryError } from "../lib/history";
import { getStockOperation, OperationError } from "../lib/stock-operation";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { readJson } from "../lib/validate";
import {
  checkDuplicateOrders,
  getOrder,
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

const idSchema = z.string().trim().min(1).max(36);
const listQuerySchema = z
  .object({
    company: idSchema,
    status: orderStatusSchema.optional(),
    party: idSchema.optional(),
    denier: z.string().max(60).optional(),
    q: z.string().max(120).optional(),
    beforeDate: z.iso.date().optional(),
    beforeId: idSchema.optional(),
  })
  .refine(
    (query) =>
      (query.beforeDate === undefined) === (query.beforeId === undefined),
  );
const duplicateQuerySchema = z.object({
  company: idSchema,
  partyId: idSchema,
  date: z.iso.date(),
  exclude: idSchema.optional(),
});
const revisionSchema = z.coerce.number().int().positive().safe();

export const ordersRoute = new Hono<AuthEnv>();
ordersRoute.use("*", requireAuth);
ordersRoute.use(
  "*",
  requireWorkPermission("orders.manage", {
    includeStockView: false,
    readPermissions: ["orders.view"],
  }),
);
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
  const query = listQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const { company, party, ...rest } = query.data;
  return c.json(
    await listOrders(getDb(c.env), {
      companyId: company,
      partyId: party,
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
  if (!canWork(c.get("profile"), "orders.manage"))
    return apiError(c, "forbidden", 403);
  const id = c.req.param("id");
  if (!z.uuid().safeParse(id).success || id !== id.toLowerCase())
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
  const company = idSchema.optional().safeParse(c.req.query("company"));
  if (!id.success || !company.success)
    return apiError(c, "invalid_request", 400);
  return c.json({ order: await getOrder(getDb(c.env), id.data, company.data) });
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
  const body = await readJson(c.req, orderUpdateInputSchema);
  if (!id.success || !body) return apiError(c, "invalid_request", 400);
  return c.json(await updateOrder(getDb(c.env), c.get("auth"), id.data, body));
});
ordersRoute.post("/:id/status", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const body = await readJson(c.req, orderStatusActionSchema);
  if (!id.success || !body) return apiError(c, "invalid_request", 400);
  return c.json(
    await changeOrderStatus(getDb(c.env), c.get("auth"), id.data, body),
  );
});
ordersRoute.delete("/:id", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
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
  if (!id.success || value === undefined)
    return apiError(c, "invalid_request", 400);
  await deleteOrder(getDb(c.env), c.get("auth"), id.data, value);
  return c.body(null, 204);
});
ordersRoute.get("/:id/history", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  if (!id.success) return apiError(c, "invalid_request", 400);
  return c.json(await getOrderHistory(getDb(c.env), id.data));
});
ordersRoute.post("/:id/versions/:version/restore", async (c) => {
  const params = z
    .object({ id: idSchema, version: revisionSchema })
    .safeParse(c.req.param());
  if (!params.success) return apiError(c, "invalid_request", 400);
  return c.json(
    await restoreOrderVersion(
      getDb(c.env),
      c.get("auth"),
      params.data.id,
      params.data.version,
    ),
  );
});
