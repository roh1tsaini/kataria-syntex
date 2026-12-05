import { Hono } from "hono";
import { uuid } from "zod";
import { canWork } from "@kataria-syntex/shared/work-role-core";
import type { WorkPermission } from "@kataria-syntex/shared/work-role-core";
import {
  dyerComparisonUpsertSchema,
  workerMonthlySettlementActionSchema,
  workerMonthlySettlementResultSchema,
  workerReconciliationQuerySchema,
} from "@kataria-syntex/shared/worker-reconciliation";
import { WORKER_SHORTAGE_SETTLEMENT_SCOPE } from "@kataria-syntex/shared/worker-reconciliation-core";
import { requireWorkPermission } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { getStockOperation, OperationError } from "../lib/stock-operation";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { readJson } from "../lib/validate";
import { JobWorkError } from "../modules/job-work-calculations";
import {
  changeWorkerMonthlySettlement,
  readMonthlyWorkerReconciliation,
  saveDyerStatementComparison,
} from "../modules/worker-reconciliation";
import type { AuthEnv } from "./auth-shared";

export const workerReconciliationRoute = new Hono<AuthEnv>();

workerReconciliationRoute.onError((error, c) => {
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

const readAccess = requireWorkPermission("job_work.manage", {
  readPermissions: ["job_work.settle"],
});
const settleAccess = requireWorkPermission("job_work.settle", {
  readPermissions: ["job_work.manage"],
});

workerReconciliationRoute.get("/", readAccess, async (c) => {
  const parsed = workerReconciliationQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return apiError(c, "invalid_request");
  return c.json(
    await readMonthlyWorkerReconciliation(
      getDb(c.env),
      parsed.data.company,
      parsed.data.month,
      parsed.data.workerId,
    ),
  );
});

workerReconciliationRoute.put("/statement", async (c) => {
  const profile = c.get("profile");
  const permission: WorkPermission | null = canWork(profile, "job_work.manage")
    ? "job_work.manage"
    : canWork(profile, "job_work.settle")
      ? "job_work.settle"
      : null;
  if (!permission) return apiError(c, "forbidden", 403);
  const input = await readJson(c.req, dyerComparisonUpsertSchema);
  if (!input) return apiError(c, "invalid_job_work");
  const baseAuth = c.get("auth");
  return c.json(
    await saveDyerStatementComparison(
      getDb(c.env),
      input,
      {
        ...baseAuth,
        workPermissions: [
          ...new Set<WorkPermission>([
            ...(baseAuth.workPermissions ?? []),
            permission,
          ]),
        ],
      },
      permission,
    ),
  );
});

workerReconciliationRoute.post("/settlements", settleAccess, async (c) => {
  const input = await readJson(c.req, workerMonthlySettlementActionSchema);
  if (!input) return apiError(c, "invalid_job_work");
  return c.json(
    await changeWorkerMonthlySettlement(
      getDb(c.env),
      input,
      c.get("auth"),
      readStockOperationReference(c.req.raw.headers),
    ),
    201,
  );
});

workerReconciliationRoute.get(
  "/settlements/operations/:id",
  readAccess,
  async (c) => {
    const id = uuid().safeParse(c.req.param("id"));
    if (!id.success || id.data !== id.data.toLowerCase())
      return apiError(c, "invalid_request");
    const found = await getStockOperation(
      getDb(c.env),
      c.get("auth").userId,
      id.data,
    );
    if (
      found.status === "unknown" ||
      found.scope !== WORKER_SHORTAGE_SETTLEMENT_SCOPE
    )
      return c.json({ status: "unknown" });
    const parsed = workerMonthlySettlementResultSchema.safeParse(found.result);
    if (!parsed.success) return apiError(c, "internal_server_error", 500);
    return c.json({
      status: "committed",
      scope: found.scope,
      createdAt: found.createdAt,
      result: parsed.data,
    });
  },
);
