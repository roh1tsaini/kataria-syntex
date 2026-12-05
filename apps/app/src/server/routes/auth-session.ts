import { Hono } from "hono";
import { and, desc, eq, isNull } from "drizzle-orm";
import { uuid } from "zod";
import { getDb } from "../lib/db";
import { devices, sessions } from "../db/schema";

import { requireAuth } from "../auth/session";
import { toIso } from "../lib/datetime";
import { clearSessionCookie, type AuthEnv } from "./auth-shared";
import { apiError } from "../lib/api-error";
import { revokeDevice } from "../auth/staff";

export const authSessionRoute = new Hono<AuthEnv>();

// ── Authed endpoints ────────────────────────────────────────────────────────

authSessionRoute.get("/me", requireAuth, async (c) => {
  const user = c.get("profile");
  if (!user) return apiError(c, "unauthorized", 401);
  return c.json({ user, device: c.get("currentDevice") ?? null });
});

authSessionRoute.post("/logout", requireAuth, async (c) => {
  const auth = c.get("auth");
  await getDb(c.env)
    .update(sessions)
    .set({ revokedAt: toIso(new Date()) })
    .where(and(eq(sessions.id, auth.sessionId), isNull(sessions.revokedAt)));
  clearSessionCookie(c);
  return c.json({ ok: true });
});

authSessionRoute.get("/devices", requireAuth, async (c) => {
  const auth = c.get("auth");
  const list = await getDb(c.env)
    .select()
    .from(devices)
    .where(and(eq(devices.userId, auth.userId), isNull(devices.revokedAt)))
    // Most recently used first — the device you just signed in from is the
    // one you are looking for.
    .orderBy(desc(devices.lastSeenAt))
    .limit(100);
  return c.json({
    devices: list.map((d) => ({
      id: d.id,
      label: d.label,
      platform: d.platform,
      userAgent: d.userAgent,
      lastSeenAt: d.lastSeenAt,
      isCurrent: d.id === auth.deviceId,
    })),
  });
});

authSessionRoute.delete("/devices/:id", requireAuth, async (c) => {
  const auth = c.get("auth");
  const parsed = uuid().toLowerCase().safeParse(c.req.param("id"));
  if (!parsed.success) return apiError(c, "invalid_request", 400);
  const deviceId = parsed.data;
  await revokeDevice(getDb(c.env), auth, auth.userId, deviceId);

  if (deviceId === auth.deviceId) {
    clearSessionCookie(c);
  }
  return c.json({ ok: true, revokedCurrent: deviceId === auth.deviceId });
});
