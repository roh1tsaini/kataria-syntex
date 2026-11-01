import { Hono } from "hono";
import { z } from "zod";
import { requireAuth } from "../auth/session";
import { requireSuperAdmin } from "../auth/permissions";
import {
  createStaff,
  listStaff,
  revokeDevice,
  setPublicRegistration,
  staffDevices,
  updateStaff,
} from "../auth/staff";
import { getDb } from "../lib/db";
import { normalizePhone } from "../lib/phone";
import { registrationsEnabled } from "../auth/registration";
import { sendOwnerMessage } from "../lib/telegram";
import { badRequest, type AuthEnv } from "./auth-shared";

const id = z.string().uuid();
const cursor = z.object({ cursor: id.optional() }).strict();
const fields = z.object({
  name: z.string().trim().min(1).max(60),
  phone: z
    .string()
    .min(10)
    .max(24)
    .regex(/^[+()\d\s.-]+$/),
  role: z.enum(["admin", "packer"]),
});
const createBody = fields.strict();
const updateBody = fields
  .partial()
  .extend({ status: z.enum(["active", "disabled"]).optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
export const authStaffRoute = new Hono<AuthEnv>();
authStaffRoute.use("/staff/*", requireAuth, requireSuperAdmin);
authStaffRoute.use("/staff", requireAuth, requireSuperAdmin);
authStaffRoute.use("/registrations", requireAuth, requireSuperAdmin);

authStaffRoute.get("/staff", async (c) => {
  const query = cursor.safeParse(c.req.query());
  if (!query.success) return badRequest(c, "invalid_request");
  return c.json(await listStaff(getDb(c.env), query.data.cursor));
});
authStaffRoute.post("/staff", async (c) => {
  const body = createBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return badRequest(c, "invalid_request");
  const phone = normalizePhone(body.data.phone);
  if (!phone) return badRequest(c, "invalid_identifier");
  const result = await createStaff(getDb(c.env), c.get("auth"), {
    ...body.data,
    phone,
  });
  await sendOwnerMessage(
    c.env,
    "Kataria Syntex: Super Admin added or activated a staff account. Review Staff in the app if this was unexpected.",
  );
  return c.json(result, 201);
});
authStaffRoute.patch("/staff/:id", async (c) => {
  const target = id.safeParse(c.req.param("id"));
  const body = updateBody.safeParse(await c.req.json().catch(() => null));
  if (!target.success || !body.success) return badRequest(c, "invalid_request");
  const phone =
    body.data.phone === undefined ? undefined : normalizePhone(body.data.phone);
  if (phone === null) return badRequest(c, "invalid_identifier");
  const result = await updateStaff(getDb(c.env), c.get("auth"), target.data, {
    ...body.data,
    phone,
  });
  await sendOwnerMessage(
    c.env,
    "Kataria Syntex: Super Admin changed staff access. New permissions take effect immediately. Review Staff in the app if this was unexpected.",
  );
  return c.json(result);
});
authStaffRoute.get("/staff/:id/devices", async (c) => {
  const target = id.safeParse(c.req.param("id"));
  const query = cursor.safeParse(c.req.query());
  if (!target.success || !query.success)
    return badRequest(c, "invalid_request");
  return c.json(
    await staffDevices(getDb(c.env), target.data, query.data.cursor),
  );
});
authStaffRoute.delete("/staff/:id/devices/:deviceId", async (c) => {
  const target = id.safeParse(c.req.param("id"));
  const device = id.safeParse(c.req.param("deviceId"));
  if (!target.success || !device.success)
    return badRequest(c, "invalid_request");
  const result = await revokeDevice(
    getDb(c.env),
    c.get("auth"),
    target.data,
    device.data,
    true,
  );
  await sendOwnerMessage(
    c.env,
    "Kataria Syntex: Super Admin revoked a signed-in device. Earlier pending approvals for that account are invalid.",
  );
  return c.json(result);
});
authStaffRoute.get("/registrations", async (c) =>
  c.json({ enabled: await registrationsEnabled(getDb(c.env)) }),
);
authStaffRoute.put("/registrations", async (c) => {
  const body = z
    .object({ enabled: z.boolean() })
    .strict()
    .safeParse(await c.req.json().catch(() => null));
  if (!body.success) return badRequest(c, "invalid_request");
  await setPublicRegistration(getDb(c.env), c.get("auth"), body.data.enabled);
  await sendOwnerMessage(
    c.env,
    `Kataria Syntex: public account requests are ${body.data.enabled ? "open" : "closed"}. Super Admin approval is still required.`,
  );
  return c.json({ enabled: body.data.enabled });
});
