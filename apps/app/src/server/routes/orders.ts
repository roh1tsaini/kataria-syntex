import { Hono } from "hono";
import { coerce, iso, object, string, uuid } from "zod";
import { ORDER_CREATE_OPERATION_SCOPE } from "@kataria-syntex/shared/orders-core";
import {
  orderCreateInputSchema,
  orderNumberingSaveSchema,
  orderRegisterCursorValue,
  orderRegisterQuerySchema,
  orderSaveResultSchema,
  orderStatusActionSchema,
  orderUpdateInputSchema,
} from "@kataria-syntex/shared/orders";
import {
  orderRowCursorSchema,
  orderRowRegisterQuerySchema,
  type OrderRowPage,
} from "@kataria-syntex/shared/job-work-flow";
import { canView } from "@kataria-syntex/shared/access";
import { requireDelete, requireEdit, requireView } from "../auth/access";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readScopedCursor, registerScope } from "../lib/register-read";
import { getStockOperation, OperationError } from "../lib/stock-operation";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { readJson } from "../lib/validate";
import { listOrderRows } from "../modules/job-work-flow";
import {
  checkDuplicateOrders,
  getOrder,
  getOrderNumbering,
  listOrderOptions,
  listOrders,
  OrderError,
} from "../modules/orders";
import {
  changeOrderStatus,
  createOrder,
  deleteOrder,
  saveOrderNumbering,
  updateOrder,
} from "../modules/orders-actions";
import type { AuthEnv } from "./auth-shared";

const idSchema = string().trim().min(1).max(36);
const companyQuery = object({ company: idSchema });
const numberingQuery = object({
  company: idSchema,
  date: iso.date().optional(),
});
const duplicateQuerySchema = object({
  company: idSchema,
  partyId: idSchema,
  date: iso.date(),
  exclude: idSchema.optional(),
});
const revisionSchema = coerce.number().int().positive().safe();

const emptyOrderRowSummary = (): OrderRowPage["summary"] => ({
  total: 0,
  count: 0,
  activeCount: 0,
  openTotal: 0,
  toSendCount: 0,
  atWorkerCount: 0,
  readyCount: 0,
  finishedCount: 0,
  cancelledCount: 0,
});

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
ordersRoute.get("/", requireView("orders"), async (c) => {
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
ordersRoute.get("/numbering", requireView("orders"), async (c) => {
  const query = numberingQuery.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  return c.json(
    await getOrderNumbering(getDb(c.env), query.data.company, query.data.date),
  );
});
ordersRoute.put("/numbering", requireEdit("orders"), async (c) => {
  const body = await readJson(c.req, orderNumberingSaveSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  return c.json(await saveOrderNumbering(getDb(c.env), c.get("auth"), body));
});
/** Also offers orders inside the Job Work and Challan forms. */
ordersRoute.get(
  "/rows",
  requireView("orders", "job_work", "challans"),
  async (c) => {
    const query = orderRowRegisterQuerySchema.safeParse(c.req.query());
    if (!query.success) return apiError(c, "invalid_request", 400);
    const { cursor: rawCursor, ...criteria } = query.data;
    // A form only offers live orders: the closed lists and the counts belong
    // to Orders.
    const orderViewer = canView(c.get("auth"), "orders");
    if (
      !orderViewer &&
      (criteria.needs === "finished" || criteria.needs === "cancelled")
    )
      return apiError(c, "forbidden", 403);
    const scope = await registerScope(c.get("auth"), "orders:rows", criteria);
    const cursor = readScopedCursor(rawCursor, scope, orderRowCursorSchema);
    if (cursor === null) return apiError(c, "invalid_request", 400);
    const page = await listOrderRows(getDb(c.env), criteria, scope, cursor);
    return c.json(
      orderViewer ? page : { ...page, summary: emptyOrderRowSummary() },
    );
  },
);
ordersRoute.get("/options", requireView("orders"), async (c) => {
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
ordersRoute.get("/duplicate-check", requireView("orders"), async (c) => {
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
ordersRoute.get("/operations/:id", requireView("orders"), async (c) => {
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
ordersRoute.get("/:id", requireView("orders"), async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  // The detail read always scopes to one company, like the register list;
  // an unscoped id read would reach across firms.
  const query = object({ company: idSchema }).safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request", 400);
  return c.json(await getOrder(getDb(c.env), id.data, query.data.company));
});
ordersRoute.post("/", requireEdit("orders"), async (c) => {
  const operation = readStockOperationReference(c.req.raw.headers);
  const body = await readJson(c.req, orderCreateInputSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  return c.json(
    await createOrder(getDb(c.env), c.get("auth"), body, operation),
    201,
  );
});
ordersRoute.put("/:id", requireEdit("orders"), async (c) => {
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
ordersRoute.post("/:id/status", requireEdit("orders"), async (c) => {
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
ordersRoute.delete("/:id", requireDelete("orders"), async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  const revision = revisionSchema.safeParse(c.req.query("revision"));
  if (!id.success || !query.success || !revision.success)
    return apiError(c, "invalid_request", 400);
  await deleteOrder(
    getDb(c.env),
    c.get("auth"),
    query.data.company,
    id.data,
    revision.data,
  );
  return c.body(null, 204);
});
