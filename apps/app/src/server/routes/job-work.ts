import { Hono } from "hono";
import { z } from "zod";
import { jobSendSchema, jobReceiptSchema } from "@kataria-syntex/shared";
import { requireAuth } from "../auth/session";
import { requireBusinessAdmin } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { readJson } from "../lib/validate";
import {
  issueJobSend,
  receiveJobSend,
  listJobSends,
  listJobStock,
  jobHistory,
  JobWorkError,
} from "../modules/job-work";
import type { AuthEnv } from "./auth-shared";

const querySchema = z.object({ company: z.string().trim().min(1).max(36) });
export const jobWorkRoute = new Hono<AuthEnv>();
jobWorkRoute.use("*", requireAuth);
jobWorkRoute.use("*", requireBusinessAdmin);
jobWorkRoute.onError((error, c) => {
  if (error instanceof JobWorkError)
    return apiError(
      c,
      error.code,
      error.code === "not_found"
        ? 404
        : error.code === "stock_unavailable" ||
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
jobWorkRoute.post("/send", async (c) => {
  const input = await readJson(c.req, jobSendSchema);
  if (!input) return apiError(c, "invalid_job_work");
  return c.json(
    { send: await issueJobSend(getDb(c.env), input, c.get("auth")) },
    201,
  );
});
jobWorkRoute.post("/receive", async (c) => {
  const input = await readJson(c.req, jobReceiptSchema);
  if (!input) return apiError(c, "invalid_job_work");
  return c.json(
    { send: await receiveJobSend(getDb(c.env), input, c.get("auth")) },
    201,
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
