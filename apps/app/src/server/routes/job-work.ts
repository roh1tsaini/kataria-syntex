import { Hono } from "hono";
import type { Context } from "hono";
import { coerce, iso, object, string } from "zod";
import {
  jobWorkReceiveRegisterCriteriaSchema,
  jobWorkReceiveSaveSchema,
  jobWorkSendCloseSchema,
  jobWorkSendRegisterCriteriaSchema,
  jobWorkSendSaveSchema,
  operationCursorSchema,
  operationDeleteSchema,
  operationIdSchema,
} from "@kataria-syntex/shared/packing-challan";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readScopedCursor, registerScope } from "../lib/register-read";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { readJson } from "../lib/validate";
import { closeJobWorkSend, listReceiveStock } from "../modules/job-work";
import {
  changeOperationDeletion,
  getOperationRecordDetail,
  listOperationRecords,
  operationHistory,
  previewNextJobWorkSendNumber,
  restoreOperationVersion,
  saveOperationRecord,
} from "../modules/operation-records";
import { operationStock } from "../modules/operation-stock";
import { registerRoute, registerSaveLookup } from "./operation-registers";
import type { AuthEnv } from "./auth-shared";

const companyQuery = object({ company: operationIdSchema });
const datedCompanyQuery = companyQuery.extend({
  date: iso.date().optional(),
});
const stockQuery = companyQuery.extend({
  recordId: operationIdSchema.optional(),
  q: string().trim().max(200).optional(),
});
const receiveStockQuery = companyQuery.extend({
  q: string().trim().max(1000).optional(),
  limit: coerce.number().int().min(1).max(200).optional(),
});
const versionParam = coerce.number().int().positive().max(2_147_483_647);

export const jobWorkRoute = registerRoute("job_work.manage");

function deleteHandler(kind: "job_work_send" | "job_work_receive") {
  return async (c: Context<AuthEnv>) => {
    const id = operationIdSchema.safeParse(c.req.param("id"));
    const query = companyQuery.safeParse(c.req.query());
    const input = await readJson(c.req, operationDeleteSchema);
    if (!id.success || !query.success || !input) {
      return apiError(c, "invalid_request", 400);
    }
    await changeOperationDeletion(getDb(c.env), c.get("auth"), kind, id.data, {
      revision: input.revision,
      company: query.data.company,
    });
    return c.body(null, 204);
  };
}

const sends = new Hono<AuthEnv>();
registerSaveLookup(sends, "job_work.manage", "job_work_send.save");

sends.get("/", async (c) => {
  const query = jobWorkSendRegisterCriteriaSchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const scope = await registerScope(
    c.get("auth"),
    "operation:job_work_send",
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
      "job_work_send",
      query.data,
      scope,
      cursor,
    ),
  );
});

sends.get("/next-number", async (c) => {
  const query = datedCompanyQuery.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  return c.json({
    number: await previewNextJobWorkSendNumber(
      getDb(c.env),
      query.data.company,
      query.data.date,
    ),
  });
});

sends.get("/stock", async (c) => {
  const query = stockQuery.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  return c.json({
    stock: await operationStock(
      getDb(c.env),
      query.data.company,
      false,
      query.data.recordId,
      query.data.q,
    ),
  });
});

sends.get("/:id/history", async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  if (!id.success || !query.success) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json({
    versions: await operationHistory(
      getDb(c.env),
      "job_work_send",
      query.data.company,
      id.data,
    ),
  });
});

sends.post("/:id/versions/:version/restore", async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  const version = versionParam.safeParse(c.req.param("version"));
  if (!id.success || !query.success || !version.success) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json(
    await restoreOperationVersion(
      getDb(c.env),
      c.get("auth"),
      "job_work_send",
      query.data.company,
      id.data,
      version.data,
    ),
  );
});

sends.post("/:id/close", async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  const input = await readJson(c.req, jobWorkSendCloseSchema);
  if (!id.success || !query.success || !input) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json(
    await closeJobWorkSend(
      getDb(c.env),
      c.get("auth"),
      query.data.company,
      id.data,
      input,
    ),
  );
});

sends.get("/:id", async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  if (!id.success || !query.success) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json(
    await getOperationRecordDetail(
      getDb(c.env),
      "job_work_send",
      query.data.company,
      id.data,
    ),
  );
});

sends.on(["POST", "PUT"], ["/", "/:id"], async (c) => {
  const id = operationIdSchema.nullable().safeParse(c.req.param("id") ?? null);
  if (!id.success || (c.req.method === "POST") !== (id.data === null)) {
    return apiError(c, "invalid_request", 400);
  }
  const reference = readStockOperationReference(c.req.raw.headers);
  const input = await readJson(c.req, jobWorkSendSaveSchema);
  if (!input) return apiError(c, "invalid_request", 400);
  return c.json(
    await saveOperationRecord(
      getDb(c.env),
      c.get("auth"),
      { kind: "job_work_send", input },
      id.data,
      reference,
    ),
    id.data ? 200 : 201,
  );
});

sends.delete("/:id", deleteHandler("job_work_send"));

jobWorkRoute.route("/sends", sends);

const receives = new Hono<AuthEnv>();
registerSaveLookup(receives, "job_work.manage", "job_work_receive.save");

receives.get("/", async (c) => {
  const query = jobWorkReceiveRegisterCriteriaSchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const scope = await registerScope(
    c.get("auth"),
    "operation:job_work_receive",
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
      "job_work_receive",
      query.data,
      scope,
      cursor,
    ),
  );
});

receives.get("/stock", async (c) => {
  const query = receiveStockQuery.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  return c.json(
    await listReceiveStock(
      getDb(c.env),
      c.get("auth"),
      query.data.company,
      query.data.q,
      query.data.limit,
    ),
  );
});

receives.get("/:id/history", async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  if (!id.success || !query.success) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json({
    versions: await operationHistory(
      getDb(c.env),
      "job_work_receive",
      query.data.company,
      id.data,
    ),
  });
});

receives.post("/:id/versions/:version/restore", async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  const version = versionParam.safeParse(c.req.param("version"));
  if (!id.success || !query.success || !version.success) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json(
    await restoreOperationVersion(
      getDb(c.env),
      c.get("auth"),
      "job_work_receive",
      query.data.company,
      id.data,
      version.data,
    ),
  );
});

receives.get("/:id", async (c) => {
  const id = operationIdSchema.safeParse(c.req.param("id"));
  const query = companyQuery.safeParse(c.req.query());
  if (!id.success || !query.success) {
    return apiError(c, "invalid_request", 400);
  }
  return c.json(
    await getOperationRecordDetail(
      getDb(c.env),
      "job_work_receive",
      query.data.company,
      id.data,
    ),
  );
});

receives.on(["POST", "PUT"], ["/", "/:id"], async (c) => {
  const id = operationIdSchema.nullable().safeParse(c.req.param("id") ?? null);
  if (!id.success || (c.req.method === "POST") !== (id.data === null)) {
    return apiError(c, "invalid_request", 400);
  }
  const reference = readStockOperationReference(c.req.raw.headers);
  const input = await readJson(c.req, jobWorkReceiveSaveSchema);
  if (!input) return apiError(c, "invalid_request", 400);
  return c.json(
    await saveOperationRecord(
      getDb(c.env),
      c.get("auth"),
      { kind: "job_work_receive", input },
      id.data,
      reference,
    ),
    id.data ? 200 : 201,
  );
});

receives.delete("/:id", deleteHandler("job_work_receive"));

jobWorkRoute.route("/receives", receives);
