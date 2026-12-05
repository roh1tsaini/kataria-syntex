import { Hono } from "hono";
import { strictObject, string, uuid } from "zod";
import {
  WORKER_ARRIVAL_CREATE_SCOPE,
  WORKER_ARRIVAL_UPDATE_SCOPE,
} from "@kataria-syntex/shared/worker-arrival-core";
import {
  workerArrivalCreateSchema,
  workerArrivalCursorSchema,
  workerArrivalRegisterQuerySchema,
  workerArrivalSaveResultSchema,
  workerArrivalUpdateSchema,
} from "@kataria-syntex/shared/worker-arrival";
import type { AuthEnv } from "./auth-shared";
import { getDb } from "../lib/db";
import { apiError } from "../lib/api-error";
import { readJson } from "../lib/validate";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { getStockOperation, OperationError } from "../lib/stock-operation";
import { recordWorkerArrival } from "../modules/worker-arrivals";
import { updateWorkerArrival } from "../modules/worker-arrival-update";
import {
  readWorkerArrival,
  listWorkerArrivals,
} from "../modules/worker-arrival-data";
import { JobWorkError } from "../modules/job-work-calculations";

const querySchema = strictObject({
  company: string().trim().min(1).max(36),
});
const idSchema = uuid();
// Mounted under jobWorkRoute, which checks authentication and current work access.
export const workerArrivalsRoute = new Hono<AuthEnv>();
workerArrivalsRoute.onError((error, c) => {
  if (error instanceof JobWorkError)
    return apiError(
      c,
      error.code,
      error.code === "not_found"
        ? 404
        : error.code === "job_work_conflict" ||
            error.code === "worker_send_closed" ||
            error.code === "stock_already_moved"
          ? 409
          : 400,
    );
  if (error instanceof OperationError)
    return apiError(
      c,
      error.code === "operation_invalid"
        ? "invalid_request"
        : error.code === "operation_corrupt"
          ? "internal_server_error"
          : error.code,
      error.code === "operation_invalid"
        ? 400
        : error.code === "operation_corrupt"
          ? 500
          : 409,
    );
  throw error;
});
workerArrivalsRoute.get("/", async (c) => {
  const query = workerArrivalRegisterQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request");
  const { company, beforeDate, beforeId, beforeWorker, edge, ...criteria } =
    query.data;
  const before =
    beforeDate && beforeId
      ? workerArrivalCursorSchema.parse({
          date: beforeDate,
          id: beforeId,
          worker: beforeWorker,
          edge,
        })
      : undefined;
  return c.json(
    await listWorkerArrivals(getDb(c.env), company, before, criteria),
  );
});
workerArrivalsRoute.post("/", async (c) => {
  const input = await readJson(c.req, workerArrivalCreateSchema);
  if (!input) return apiError(c, "invalid_job_work");
  const operation = readStockOperationReference(c.req.raw.headers);
  return c.json(
    await recordWorkerArrival(getDb(c.env), input, c.get("auth"), operation),
    201,
  );
});
workerArrivalsRoute.get("/operations/:id", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  if (!id.success || id.data !== id.data.toLowerCase())
    return apiError(c, "invalid_request");
  const found = await getStockOperation(
    getDb(c.env),
    c.get("auth").userId,
    id.data,
  );
  if (
    found.status === "unknown" ||
    ![WORKER_ARRIVAL_CREATE_SCOPE, WORKER_ARRIVAL_UPDATE_SCOPE].includes(
      found.scope,
    )
  )
    return c.json({ status: "unknown" });
  const parsed = workerArrivalSaveResultSchema.safeParse(found.result);
  if (!parsed.success || parsed.data.operationId !== id.data)
    throw new OperationError("operation_corrupt", 500);
  return c.json({
    status: "committed",
    scope: found.scope,
    createdAt: found.createdAt,
    result: parsed.data,
  });
});
workerArrivalsRoute.get("/:id", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const query = querySchema.safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request");
  return c.json({
    record: await readWorkerArrival(getDb(c.env), id.data, query.data.company),
  });
});
workerArrivalsRoute.put("/:id", async (c) => {
  const input = await readJson(c.req, workerArrivalUpdateSchema);
  const id = idSchema.safeParse(c.req.param("id"));
  if (!input || !id.success || input.arrival.id !== id.data)
    return apiError(c, "invalid_job_work");
  const operation = readStockOperationReference(c.req.raw.headers);
  return c.json(
    await updateWorkerArrival(getDb(c.env), input, c.get("auth"), operation),
  );
});
