import { Hono } from "hono";
import { requireAuth } from "../auth/session";
import { requireSuperAdmin } from "../auth/permissions";
import {
  createStaff,
  listStaff,
  revokeDevice,
  staffDevices,
  updateStaff,
} from "../auth/staff";
import {
  requireStaffCreateInput,
  requireStaffId,
  requireStaffUpdateInput,
  staffCursorSchema,
} from "../auth/staff-inputs";
import { getDb } from "../lib/db";
import { sendPrivateGroupMessage } from "../lib/telegram";
import { badRequest, type AuthEnv } from "./auth-shared";

function queueNotice(
  c: import("hono").Context<AuthEnv>,
  env: AuthEnv["Bindings"],
  text: string,
) {
  const notice = sendPrivateGroupMessage(env, text);
  try {
    c.executionCtx.waitUntil(notice);
  } catch {
    void notice;
  }
}

export const authStaffRoute = new Hono<AuthEnv>();
authStaffRoute.use("/staff/*", requireAuth, requireSuperAdmin);
authStaffRoute.use("/staff", requireAuth, requireSuperAdmin);

authStaffRoute.get("/staff", async (c) => {
  const query = staffCursorSchema.safeParse(c.req.query());
  if (!query.success) return badRequest(c, "invalid_request");
  return c.json(await listStaff(getDb(c.env), query.data.cursor));
});
authStaffRoute.post("/staff", async (c) => {
  const input = requireStaffCreateInput(await c.req.json().catch(() => null));
  const result = await createStaff(getDb(c.env), c.get("auth"), input);
  queueNotice(
    c,
    c.env,
    "Kataria Syntex: Super Admin created a staff account. Review Staff in the app if this was unexpected.",
  );
  return c.json(result, 201);
});
authStaffRoute.patch("/staff/:id", async (c) => {
  const target = requireStaffId(c.req.param("id"));
  const input = requireStaffUpdateInput(await c.req.json().catch(() => null));
  const result = await updateStaff(getDb(c.env), c.get("auth"), target, input);
  queueNotice(
    c,
    c.env,
    "Kataria Syntex: Super Admin changed staff access. New permissions take effect immediately. Review Staff in the app if this was unexpected.",
  );
  return c.json(result);
});
authStaffRoute.get("/staff/:id/devices", async (c) => {
  const target = requireStaffId(c.req.param("id"));
  const query = staffCursorSchema.safeParse(c.req.query());
  if (!query.success) return badRequest(c, "invalid_request");
  return c.json(await staffDevices(getDb(c.env), target, query.data.cursor));
});
authStaffRoute.delete("/staff/:id/devices/:deviceId", async (c) => {
  const target = requireStaffId(c.req.param("id"));
  const device = requireStaffId(c.req.param("deviceId"));
  const result = await revokeDevice(
    getDb(c.env),
    c.get("auth"),
    target,
    device,
    true,
  );
  queueNotice(
    c,
    c.env,
    "Kataria Syntex: Super Admin revoked a signed-in device. Earlier pending approvals for that account are invalid.",
  );
  return c.json(result);
});
