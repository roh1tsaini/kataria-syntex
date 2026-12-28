import { Hono } from "hono";
import type { Context } from "hono";
import { iso, object } from "zod";
import {
  operationCursorSchema,
  operationDeleteSchema,
  operationIdSchema,
} from "@kataria-syntex/shared/challan";
import {
  jobWorkBulkReturnSchema,
  jobWorkLotAssignSchema,
  jobWorkLotCursorSchema,
  jobWorkLotsQuerySchema,
  jobWorkRecordsQuerySchema,
  jobWorkRejectRemoveSchema,
  jobWorkReturnCreateSchema,
  jobWorkReturnUpdateSchema,
  jobWorkSaveSchema,
  pastConesQuerySchema,
  type JobWorkLotsPage,
} from "@kataria-syntex/shared/job-work-flow";
import { canView } from "@kataria-syntex/shared/access";
import { requireDelete, requireEdit, requireView } from "../auth/access";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readScopedCursor, registerScope } from "../lib/register-read";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { readJson } from "../lib/validate";
import {
  assignJobWorkLot,
  createBulkJobWorkReturns,
  createJobWorkReturn,
  deleteJobWorkReturn,
  getJobWorkRecordDetail,
  getNextNumbers,
  getPastCones,
  listJobWorkLots,
  listJobWorkRejects,
  listJobWorkWorkers,
  removeJobWorkRejects,
  reopenJobWorkLot,
  saveJobWorkRecord,
  updateJobWorkReturn,
} from "../modules/job-work-flow";
import {
  changeOperationDeletion,
  listOperationRecords,
} from "../modules/operation-records";
import { registerRoute, registerSaveLookup } from "./operation-registers";
import type { AuthEnv } from "./auth-shared";

const companyQuery = object({ company: operationIdSchema });
const datedCompanyQuery = companyQuery.extend({
  date: iso.date().optional(),
});
export const jobWorkRoute = registerRoute();

const EMPTY_LOT_SUMMARY: JobWorkLotsPage["summary"] = {
  total: 0,
  count: 0,
  openTotal: 0,
  outCount: 0,
  partialCount: 0,
  returnedCount: 0,
};

function resolveCompany(c: Context<AuthEnv>, bodyCompany?: string) {
  const value = c.req.query("company") ?? bodyCompany;
  const parsed = operationIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ── New Job Work flow routes ────────────────────────────────────────────────

/** Both the Job Work form and the Challan form preview their next numbers. */
jobWorkRoute.get(
  "/next-numbers",
  requireView("job_work", "challans"),
  async (c) => {
    const query = datedCompanyQuery.safeParse(c.req.query());
    if (!query.success) return apiError(c, "invalid_request", 400);
    return c.json(
      await getNextNumbers(getDb(c.env), query.data.company, query.data.date),
    );
  },
);

jobWorkRoute.get("/past-cones", requireView("job_work"), async (c) => {
  const query = pastConesQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  return c.json(
    await getPastCones(getDb(c.env), query.data.company, {
      denier: query.data.denier,
      worker: query.data.worker,
    }),
  );
});

/** Tracker compares the same figures by job worker. */
jobWorkRoute.get("/workers", requireView("job_work", "tracker"), async (c) => {
  const query = companyQuery.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  return c.json(await listJobWorkWorkers(getDb(c.env), query.data.company));
});

jobWorkRoute.get("/rejects", requireView("job_work"), async (c) => {
  const query = companyQuery.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  return c.json(await listJobWorkRejects(getDb(c.env), query.data.company));
});

/** Also offers returned lots inside the Challan form and tells the Tracker story. */
jobWorkRoute.get(
  "/lots",
  requireView("job_work", "challans", "tracker"),
  async (c) => {
    const query = jobWorkLotsQuerySchema.safeParse(c.req.query());
    if (!query.success) return apiError(c, "invalid_request", 400);
    const { cursor: rawCursor, ...criteria } = query.data;
    const scope = await registerScope(c.get("auth"), "job-work:lots", criteria);
    const cursor = readScopedCursor(rawCursor, scope, jobWorkLotCursorSchema);
    if (cursor === null) return apiError(c, "invalid_request", 400);
    const page = await listJobWorkLots(getDb(c.env), criteria, scope, cursor);
    // The counts belong to Job Work.
    return c.json(
      canView(c.get("auth"), "job_work")
        ? page
        : { ...page, summary: EMPTY_LOT_SUMMARY },
    );
  },
);

jobWorkRoute.post("/lots/:id/returns", requireEdit("job_work"), async (c) => {
  const lotId = operationIdSchema.safeParse(c.req.param("id"));
  const body = await readJson(c.req, jobWorkReturnCreateSchema);
  if (!lotId.success || !body) return apiError(c, "invalid_request", 400);
  const company = resolveCompany(c, body.company);
  if (!company) return apiError(c, "invalid_request", 400);
  return c.json(
    await createJobWorkReturn(
      getDb(c.env),
      c.get("auth"),
      company,
      lotId.data,
      body,
    ),
    201,
  );
});

jobWorkRoute.post("/lots/:id/reopen", requireEdit("job_work"), async (c) => {
  const lotId = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  if (!lotId.success || !query.success) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json(
    await reopenJobWorkLot(
      getDb(c.env),
      c.get("auth"),
      query.data.company,
      lotId.data,
    ),
  );
});

jobWorkRoute.post("/lots/:id/assign", requireEdit("job_work"), async (c) => {
  const lotId = operationIdSchema.safeParse(c.req.param("id"));
  const body = await readJson(c.req, jobWorkLotAssignSchema);
  if (!lotId.success || !body) return apiError(c, "invalid_request", 400);
  const company = resolveCompany(c, body.company);
  if (!company) return apiError(c, "invalid_request", 400);
  return c.json(
    await assignJobWorkLot(
      getDb(c.env),
      c.get("auth"),
      company,
      lotId.data,
      body,
    ),
  );
});

jobWorkRoute.post(
  "/lots/:id/rejects/remove",
  requireEdit("job_work"),
  async (c) => {
    const lotId = operationIdSchema.safeParse(c.req.param("id"));
    const body = await readJson(c.req, jobWorkRejectRemoveSchema);
    if (!lotId.success || !body) return apiError(c, "invalid_request", 400);
    const company = resolveCompany(c, body.company);
    if (!company) return apiError(c, "invalid_request", 400);
    return c.json(
      await removeJobWorkRejects(
        getDb(c.env),
        c.get("auth"),
        company,
        lotId.data,
        body,
      ),
    );
  },
);

jobWorkRoute.post("/returns", requireEdit("job_work"), async (c) => {
  const body = await readJson(c.req, jobWorkBulkReturnSchema);
  if (!body) return apiError(c, "invalid_request", 400);
  const company = resolveCompany(c, body.company);
  if (!company) return apiError(c, "invalid_request", 400);
  return c.json(
    await createBulkJobWorkReturns(getDb(c.env), c.get("auth"), company, body),
    201,
  );
});

jobWorkRoute.put("/returns/:id", requireEdit("job_work"), async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const body = await readJson(c.req, jobWorkReturnUpdateSchema);
  if (!id.success || !body) return apiError(c, "invalid_request", 400);
  const company = resolveCompany(c, body.company);
  if (!company) return apiError(c, "invalid_request", 400);
  return c.json(
    await updateJobWorkReturn(
      getDb(c.env),
      c.get("auth"),
      company,
      id.data,
      body,
    ),
  );
});

jobWorkRoute.delete("/returns/:id", requireDelete("job_work"), async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request", 400);
  return c.json(
    await deleteJobWorkReturn(
      getDb(c.env),
      c.get("auth"),
      query.data.company,
      id.data,
    ),
  );
});

const records = new Hono<AuthEnv>();
registerSaveLookup(records, "job_work.save", "job_work");

records.get("/", requireView("job_work"), async (c) => {
  const query = jobWorkRecordsQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const scope = await registerScope(
    c.get("auth"),
    "operation:job_work",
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
      "job_work",
      query.data,
      scope,
      cursor,
    ),
  );
});

records.get("/:id", requireView("job_work"), async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request", 400);
  return c.json(
    await getJobWorkRecordDetail(getDb(c.env), query.data.company, id.data),
  );
});

records.on(
  ["POST", "PUT"],
  ["/", "/:id"],
  requireEdit("job_work"),
  async (c) => {
    const id = operationIdSchema
      .nullable()
      .safeParse(c.req.param("id") ?? null);
    if (!id.success || (c.req.method === "POST") !== (id.data === null)) {
      return apiError(c, "invalid_request", 400);
    }
    const reference = readStockOperationReference(c.req.raw.headers);
    const input = await readJson(c.req, jobWorkSaveSchema);
    if (!input) return apiError(c, "invalid_request", 400);
    return c.json(
      await saveJobWorkRecord(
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

records.delete("/:id", requireDelete("job_work"), async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  const input = await readJson(c.req, operationDeleteSchema);
  if (!id.success || !query.success || !input) {
    return apiError(c, "invalid_request", 400);
  }
  await changeOperationDeletion(
    getDb(c.env),
    c.get("auth"),
    "job_work",
    id.data,
    { revision: input.revision, company: query.data.company },
  );
  return c.body(null, 204);
});

jobWorkRoute.route("/records", records);
