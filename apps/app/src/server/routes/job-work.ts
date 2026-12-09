import { Hono } from "hono";
import { array, object, string, uuid } from "zod";
import {
  colourProgramCreateSchema,
  colourProgramDeliveryCreateSchema,
  colourProgramQuerySchema,
  colourProgramUpdateSchema,
} from "@kataria-syntex/shared/colour-program";
import {
  jobSendCreateQuerySchema,
  jobSendCursorSchema,
  jobSendListCriteriaSchema,
  jobSendRequestHash,
  jobSendSchema,
} from "@kataria-syntex/shared/job-work";
import { JOB_SEND_CREATE_SCOPE } from "@kataria-syntex/shared/job-work-core";
import {
  workerQualityLedgerQuerySchema,
  workerQualityOpeningUpsertSchema,
} from "@kataria-syntex/shared/worker-quality-ledger";
import { MissingCaseError } from "@kataria-syntex/shared/worker-missing";
import { sharedChallanUrl } from "@kataria-syntex/shared/shared-documents";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readJson } from "../lib/validate";
import {
  issueJobSend,
  findJobSendCreate,
  listJobSendsRegister,
  listJobStock,
  jobHistory,
  readJobSend,
  JobWorkError,
} from "../modules/job-work";
import { readScopedCursor, registerScope } from "../lib/register-read";
import type { AuthEnv } from "./auth-shared";
import { RawStockError } from "../modules/raw-stock-error";
import { workerArrivalsRoute } from "./worker-arrivals";
import { workerResponsibilityRoute } from "./worker-responsibility";
import { workerReconciliationRoute } from "./worker-reconciliation";
import {
  readWorkerSendBalances,
  completeWorkerSend,
} from "../modules/worker-send-balance";
import { WORKER_SEND_COMPLETE_SCOPE } from "@kataria-syntex/shared/worker-send-balance-core";
import {
  workerSendCompleteResultSchema,
  workerSendCompleteSchema,
} from "@kataria-syntex/shared/worker-send-balance";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { getStockOperation, OperationError } from "../lib/stock-operation";
import {
  getOrCreateChallanLink,
  revokeChallanLink,
} from "../modules/shared-documents";
import {
  createColourProgramEntry,
  deleteColourProgramEntry,
  getColourProgramEntry,
  getColourProgramHistory,
  listColourProgram,
  recordColourProgramDelivery,
  updateColourProgramEntry,
} from "../modules/colour-program";
import {
  readWorkerQualityLedger,
  upsertWorkerQualityOpening,
} from "../modules/worker-quality-ledger";

const querySchema = object({ company: string().trim().min(1).max(36) });
export const jobWorkRoute = new Hono<AuthEnv>();
jobWorkRoute.use("*", requireAuth);
jobWorkRoute.route("/responsibility", workerResponsibilityRoute);
jobWorkRoute.route("/reconciliation", workerReconciliationRoute);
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
            error.code === "job_work_conflict" ||
            error.code === "colour_program_revision_conflict"
          ? 409
          : 400,
    );
  throw error;
});
jobWorkRoute.get("/stock", async (c) => {
  const query = querySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request");
  return c.json({
    stock: await listJobStock(getDb(c.env), query.data.company),
  });
});
jobWorkRoute.get("/sends", async (c) => {
  const query = jobSendListCriteriaSchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request");
  const scope = await registerScope(c.get("auth"), "job-sends", query.data);
  const cursor = readScopedCursor(
    c.req.query("cursor"),
    scope,
    jobSendCursorSchema,
  );
  if (cursor === null) return apiError(c, "invalid_request");
  return c.json(
    await listJobSendsRegister(getDb(c.env), query.data, scope, cursor),
  );
});
jobWorkRoute.get("/balances", async (c) => {
  const parsed = object({
    company: string().trim().min(1).max(36),
    sendIds: array(string().trim().min(1).max(36)).max(200),
  }).safeParse({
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
  if (!uuid().safeParse(id).success || id !== id.toLowerCase())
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
      send: await issueJobSend(
        getDb(c.env),
        input,
        auth,
        c.get("profile")?.name,
      ),
    },
    201,
  );
});
jobWorkRoute.get("/send/:id/create", async (c) => {
  const id = c.req.param("id");
  const query = jobSendCreateQuerySchema.safeParse(c.req.query());
  if (
    !query.success ||
    !uuid().safeParse(id).success ||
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
    .extend({ id: string().trim().min(1).max(36) })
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

const sendIdSchema = uuid().toLowerCase();

jobWorkRoute.get("/sends/:id", async (c) => {
  const parsed = querySchema
    .extend({ id: string().trim().min(1).max(36) })
    .safeParse({ ...c.req.query(), id: c.req.param("id") });
  if (!parsed.success) return apiError(c, "invalid_request");
  const send = await readJobSend(
    getDb(c.env),
    parsed.data.company,
    parsed.data.id,
  );
  if (!send) return apiError(c, "not_found", 404);
  // The balance rides along so a detail needs one request, not a waterfall.
  const balances = await readWorkerSendBalances(
    getDb(c.env),
    parsed.data.company,
    [send.id],
  );
  return c.json({ send, balance: balances[send.id] ?? null });
});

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

jobWorkRoute.get("/colour-program", async (c) => {
  const parsed = colourProgramQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return apiError(c, "invalid_request");
  return c.json(await listColourProgram(getDb(c.env), parsed.data));
});

jobWorkRoute.get("/colour-program/:id", async (c) => {
  const parsed = querySchema
    .extend({ id: string().trim().min(1).max(36) })
    .safeParse({ ...c.req.query(), id: c.req.param("id") });
  if (!parsed.success) return apiError(c, "invalid_request");
  const entry = await getColourProgramEntry(
    getDb(c.env),
    parsed.data.company,
    parsed.data.id,
  );
  if (!entry) return apiError(c, "not_found", 404);
  return c.json({ entry });
});

jobWorkRoute.post("/colour-program", async (c) => {
  const input = await readJson(c.req, colourProgramCreateSchema);
  if (!input) return apiError(c, "invalid_job_work");
  return c.json(
    {
      entry: await createColourProgramEntry(getDb(c.env), input, c.get("auth")),
    },
    201,
  );
});

jobWorkRoute.put("/colour-program/:id", async (c) => {
  const raw = await c.req.json<unknown>().catch(() => null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return apiError(c, "invalid_job_work");
  const parsed = colourProgramUpdateSchema.safeParse({
    ...raw,
    id: c.req.param("id"),
  });
  if (!parsed.success) return apiError(c, "invalid_job_work");
  return c.json({
    entry: await updateColourProgramEntry(
      getDb(c.env),
      parsed.data,
      c.get("auth"),
    ),
  });
});

jobWorkRoute.get("/colour-program/:id/history", async (c) => {
  const entryId = sendIdSchema.safeParse(c.req.param("id"));
  if (!entryId.success) return apiError(c, "invalid_request");
  return c.json(await getColourProgramHistory(getDb(c.env), entryId.data));
});

jobWorkRoute.post("/colour-program/:id/deliveries", async (c) => {
  const raw = await c.req.json<unknown>().catch(() => null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return apiError(c, "invalid_job_work");
  const parsed = colourProgramDeliveryCreateSchema.safeParse({
    ...raw,
    entryId: c.req.param("id"),
  });
  if (!parsed.success) return apiError(c, "invalid_job_work");
  return c.json(
    {
      entry: await recordColourProgramDelivery(
        getDb(c.env),
        parsed.data,
        c.get("auth"),
      ),
    },
    201,
  );
});

jobWorkRoute.delete("/colour-program/:id", async (c) => {
  const entryId = sendIdSchema.safeParse(c.req.param("id"));
  const query = querySchema.safeParse(c.req.query());
  if (!entryId.success || !query.success) return apiError(c, "invalid_request");
  await deleteColourProgramEntry(
    getDb(c.env),
    query.data.company,
    entryId.data,
    c.get("auth"),
  );
  return c.json({ ok: true });
});

jobWorkRoute.get("/worker-ledger", async (c) => {
  const parsed = workerQualityLedgerQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return apiError(c, "invalid_request");
  return c.json(
    await readWorkerQualityLedger(
      getDb(c.env),
      parsed.data.company,
      parsed.data.workerId,
    ),
  );
});

jobWorkRoute.put("/worker-ledger/opening", async (c) => {
  const input = await readJson(c.req, workerQualityOpeningUpsertSchema);
  if (!input) return apiError(c, "invalid_job_work");
  return c.json(
    await upsertWorkerQualityOpening(getDb(c.env), input, c.get("auth")),
  );
});
