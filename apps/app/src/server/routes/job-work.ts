import { Hono } from "hono";
import { z } from "zod";
import {
  JOB_SEND_CREATE_SCOPE,
  jobSendCreateQuerySchema,
  jobSendRequestHash,
  jobSendSchema,
  MissingCaseError,
  sharedChallanUrl,
} from "@kataria-syntex/shared";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readJson } from "../lib/validate";
import {
  issueJobSend,
  findJobSendCreate,
  listJobSends,
  listJobStock,
  jobHistory,
  JobWorkError,
} from "../modules/job-work";
import type { AuthEnv } from "./auth-shared";
import { RawStockError } from "../modules/raw-stock-error";
import { workerArrivalsRoute } from "./worker-arrivals";
import { workerResponsibilityRoute } from "./worker-responsibility";
import {
  readWorkerSendBalances,
  completeWorkerSend,
} from "../modules/worker-send-balance";
import {
  workerSendCompleteSchema,
  workerSendCompleteResultSchema,
  WORKER_SEND_COMPLETE_SCOPE,
} from "@kataria-syntex/shared";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { getStockOperation, OperationError } from "../lib/stock-operation";
import {
  getOrCreateChallanLink,
  revokeChallanLink,
} from "../modules/shared-documents";

const querySchema = z.object({ company: z.string().trim().min(1).max(36) });
export const jobWorkRoute = new Hono<AuthEnv>();
jobWorkRoute.use("*", requireAuth);
jobWorkRoute.route("/responsibility", workerResponsibilityRoute);
jobWorkRoute.use(
  "*",
  requireWorkPermission("job_work.manage", {
    readPermissions: ["job_work.settle"],
  }),
);
jobWorkRoute.route("/arrivals", workerArrivalsRoute);
jobWorkRoute.onError((error, c) => {
  if (error instanceof MissingCaseError) return apiError(c, error.code, 409);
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
  if (error instanceof RawStockError)
    return apiError(c, error.code, error.status);
  if (error instanceof JobWorkError)
    return apiError(
      c,
      error.code,
      error.code === "not_found"
        ? 404
        : error.code === "stock_unavailable" ||
            error.code === "worker_send_closed" ||
            error.code === "job_work_conflict"
          ? 409
          : 400,
    );
  throw error;
});
jobWorkRoute.get("/", async (c) => {
  const query = querySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request");
  const db = getDb(c.env);
  const [stock, sends] = await Promise.all([
    listJobStock(db, query.data.company),
    listJobSends(db, query.data.company),
  ]);
  return c.json({ stock, sends });
});
jobWorkRoute.get("/balances", async (c) => {
  const parsed = z
    .object({
      company: z.string().trim().min(1).max(36),
      sendIds: z.array(z.string().trim().min(1).max(36)).max(200),
    })
    .safeParse({
      company: c.req.query("company"),
      sendIds: c.req.queries("sendId") ?? [],
    });
  if (!parsed.success) return apiError(c, "invalid_request");
  return c.json({
    balances: await readWorkerSendBalances(
      getDb(c.env),
      parsed.data.company,
      parsed.data.sendIds,
    ),
  });
});
jobWorkRoute.post("/complete", async (c) => {
  const input = await readJson(c.req, workerSendCompleteSchema);
  if (!input) return apiError(c, "invalid_job_work");
  return c.json(
    await completeWorkerSend(
      getDb(c.env),
      input,
      c.get("auth"),
      readStockOperationReference(c.req.raw.headers),
    ),
  );
});
jobWorkRoute.get("/operations/:id", async (c) => {
  const id = c.req.param("id");
  if (!z.uuid().safeParse(id).success || id !== id.toLowerCase())
    return apiError(c, "invalid_request");
  const found = await getStockOperation(getDb(c.env), c.get("auth").userId, id);
  if (found.status === "unknown" || found.scope !== WORKER_SEND_COMPLETE_SCOPE)
    return c.json({ status: "unknown" });
  const result = workerSendCompleteResultSchema.safeParse(found.result);
  if (!result.success || result.data.operationId !== id)
    throw new OperationError("operation_corrupt", 500);
  return c.json({
    status: "committed",
    scope: found.scope,
    createdAt: found.createdAt,
    result: result.data,
  });
});
jobWorkRoute.post("/send", async (c) => {
  const input = await readJson(c.req, jobSendSchema);
  if (!input) return apiError(c, "invalid_job_work");
  const auth = c.get("auth");
  return c.json(
    {
      status: "committed" as const,
      scope: JOB_SEND_CREATE_SCOPE,
      companyId: input.companyId,
      userId: auth.userId,
      requestHash: await jobSendRequestHash(input),
      send: await issueJobSend(getDb(c.env), input, auth),
    },
    201,
  );
});
jobWorkRoute.get("/send/:id/create", async (c) => {
  const id = c.req.param("id");
  const query = jobSendCreateQuerySchema.safeParse(c.req.query());
  if (
    !query.success ||
    !z.uuid().safeParse(id).success ||
    id !== id.toLowerCase()
  )
    return apiError(c, "invalid_request");
  const userId = c.get("auth").userId;
  const found = await findJobSendCreate(
    getDb(c.env),
    query.data.company,
    userId,
    id,
    query.data.hash,
  );
  return c.json(
    found.status === "committed"
      ? {
          ...found,
          scope: JOB_SEND_CREATE_SCOPE,
          companyId: query.data.company,
          userId,
        }
      : found,
  );
});
jobWorkRoute.get("/:id/history", async (c) => {
  const parsed = querySchema
    .extend({ id: z.string().trim().min(1).max(36) })
    .safeParse({ ...c.req.query(), id: c.req.param("id") });
  if (!parsed.success) return apiError(c, "invalid_request");
  return c.json({
    versions: await jobHistory(
      getDb(c.env),
      parsed.data.company,
      parsed.data.id,
    ),
  });
});

const sendIdSchema = z.uuid().toLowerCase();

jobWorkRoute.post("/sends/:id/share-link", async (c) => {
  const sendId = sendIdSchema.safeParse(c.req.param("id"));
  if (!sendId.success) return apiError(c, "invalid_request");
  const code = await getOrCreateChallanLink(
    getDb(c.env),
    c.get("auth"),
    sendId.data,
  );
  return c.json({ url: sharedChallanUrl(code) });
});

jobWorkRoute.delete("/sends/:id/share-link", async (c) => {
  const sendId = sendIdSchema.safeParse(c.req.param("id"));
  if (!sendId.success) return apiError(c, "invalid_request");
  await revokeChallanLink(getDb(c.env), c.get("auth"), sendId.data);
  return c.json({ ok: true });
});
