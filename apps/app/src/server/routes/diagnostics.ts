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
  if (c.req.bodyCache.json) {
    try {
      const body: unknown = await c.req.bodyCache.json;
      if (JSON.stringify(body).length > 1024)
        return c.json({ error: "invalid_request" }, 400);
      const parsed = clientDiagnosticSchema.safeParse(body);
      if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
      const report = await recordDiagnostic(c.env.DIAGNOSTICS_DB, parsed.data);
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
  }
  const reader = c.req.raw.body?.getReader();
  if (!reader) return c.json({ error: "invalid_request" }, 400);
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1024) {
        void reader.cancel().catch(() => undefined);
        return c.json({ error: "invalid_request" }, 400);
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.length;
    }
    const parsed = clientDiagnosticSchema.safeParse(
      JSON.parse(new TextDecoder().decode(body)),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const report = await recordDiagnostic(c.env.DIAGNOSTICS_DB, parsed.data);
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
