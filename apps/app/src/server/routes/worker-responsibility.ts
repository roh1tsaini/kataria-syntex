import { Hono } from "hono";
import { iso, strictObject, string, uuid } from "zod";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import { WORKER_RESPONSIBILITY_SCOPE } from "@kataria-syntex/shared/worker-responsibility-core";
import {
  workerResponsibilityActionSchema,
  workerResponsibilityResultSchema,
} from "@kataria-syntex/shared/worker-responsibility";
import { requireWorkPermission } from "../auth/permissions";
import { getDb } from "../lib/db";
import { apiError } from "../lib/api-error";
import { readJson } from "../lib/validate";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { getStockOperation, OperationError } from "../lib/stock-operation";
import {
  changeWorkerResponsibility,
  listWorkerResponsibility,
  listWorkerResponsibilityHistory,
} from "../modules/worker-responsibility";
import type { AuthEnv } from "./auth-shared";

export const workerResponsibilityRoute = new Hono<AuthEnv>();
const readAccess = requireWorkPermission("job_work.manage", {
  readPermissions: ["job_work.settle"],
});
workerResponsibilityRoute.get("/history", readAccess, async (c) => {
  const parsed = strictObject({
    company: string().trim().min(1).max(36).toLowerCase(),
    sendId: string().trim().min(1).max(36).toLowerCase(),
    beforeAt: iso.datetime().optional(),
    beforeId: uuid().toLowerCase().optional(),
  })
    .refine((value) => Boolean(value.beforeAt) === Boolean(value.beforeId))
    .safeParse(c.req.query());
  if (!parsed.success) return apiError(c, "invalid_request");
  const { company, sendId, beforeAt, beforeId } = parsed.data;
  return c.json(
    await listWorkerResponsibilityHistory(
      getDb(c.env),
      company,
      sendId,
      beforeAt && beforeId ? { at: beforeAt, id: beforeId } : undefined,
    ),
  );
});
workerResponsibilityRoute.get("/", readAccess, async (c) => {
  const input = strictObject({
    company: string().trim().min(1).max(36).toLowerCase(),
    sendId: string().trim().min(1).max(36).toLowerCase(),
    afterId: uuid().toLowerCase().optional(),
  }).safeParse(c.req.query());
  if (!input.success) return apiError(c, "invalid_request");
  return c.json(
    await listWorkerResponsibility(
      getDb(c.env),
      input.data.company,
      input.data.sendId,
      input.data.afterId,
    ),
  );
});
workerResponsibilityRoute.post("/", async (c) => {
  if (
    !canWork(c.get("profile"), "job_work.manage") &&
    !canWork(c.get("profile"), "job_work.settle")
  )
    return apiError(c, "forbidden", 403);
  const input = await readJson(c.req, workerResponsibilityActionSchema);
  if (!input) return apiError(c, "invalid_job_work");
  const permission =
    input.kind === "settle" ||
    input.kind === "reopen" ||
    input.kind === "reopen_send"
      ? "job_work.settle"
      : "job_work.manage";
  if (!canWork(c.get("profile"), permission))
    return apiError(c, "forbidden", 403);
  return c.json(
    await changeWorkerResponsibility(
      getDb(c.env),
      input,
      c.get("auth"),
      readStockOperationReference(c.req.raw.headers),
    ),
  );
});
workerResponsibilityRoute.get("/operations/:id", readAccess, async (c) => {
  const id = uuid().safeParse(c.req.param("id"));
  if (!id.success || id.data !== id.data.toLowerCase())
    return apiError(c, "invalid_request");
  const found = await getStockOperation(
    getDb(c.env),
    c.get("auth").userId,
    id.data,
  );
  if (found.status === "unknown" || found.scope !== WORKER_RESPONSIBILITY_SCOPE)
    return c.json({ status: "unknown" });
  const parsed = workerResponsibilityResultSchema.safeParse(found.result);
  if (!parsed.success || parsed.data.operationId !== id.data)
    throw new OperationError("operation_corrupt", 500);
  return c.json({
    status: "committed",
    scope: found.scope,
    createdAt: found.createdAt,
    result: parsed.data,
  });
});
