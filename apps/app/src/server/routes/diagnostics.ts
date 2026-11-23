import { Hono } from "hono";
import { z } from "zod";
import { requireAuth } from "../auth/session";
import { requireSuperAdmin } from "../auth/permissions";
import {
  clientDiagnosticSchema,
  listDiagnostics,
  recordDiagnostic,
} from "../lib/diagnostics";
import { consumeFastBudget } from "../lib/fast-budget";
import { sendDiagnosticAlert } from "../lib/diagnostic-alert";
import { readJson } from "../lib/validate";
import type { AuthEnv } from "./auth-shared";

export const diagnosticsRoute = new Hono<AuthEnv>();
diagnosticsRoute.use("*", requireAuth);
diagnosticsRoute.post("/", async (c) => {
  if (
    !consumeFastBudget(
      `diagnostics:device:${c.get("auth").deviceId}`,
      10,
      60_000,
    )
  )
    return c.body(null, 204);
  try {
    const input = await readJson(c.req, clientDiagnosticSchema);
    if (!input) return c.json({ error: "invalid_request" }, 400);
    const report = await recordDiagnostic(c.env.DIAGNOSTICS_DB, input);
    if (report.alert) {
      const notice = sendDiagnosticAlert(c.env, report.alert).catch(
        () => undefined,
      );
      try {
        c.executionCtx.waitUntil(notice);
      } catch {
        void notice;
      }
    }
    return c.body(null, 204);
  } catch {
    return c.json({ error: "invalid_request" }, 400);
  }
});
diagnosticsRoute.get("/", requireSuperAdmin, async (c) => {
  const parsed = z
    .strictObject({
      cursor: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
    .safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
  c.header("Cache-Control", "no-store");
  return c.json(
    await listDiagnostics(c.env.DIAGNOSTICS_DB, parsed.data.cursor),
  );
});
