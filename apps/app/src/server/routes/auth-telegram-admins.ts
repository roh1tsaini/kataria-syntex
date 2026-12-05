import { Hono } from "hono";
import { number, object, string, union } from "zod";
import { requireSuperAdmin } from "../auth/permissions";
import { requireAuth } from "../auth/session";
import {
  addTelegramAdmin,
  listTelegramAdmins,
  removeTelegramAdmin,
} from "../auth/telegram-admins";
import { listManagementEvents } from "../auth/management-events";
import { getDb } from "../lib/db";
import { badRequest, type AuthEnv } from "./auth-shared";

const numericTelegramId = string()
  .regex(/^\d{1,16}$/)
  .refine((value) => Number.isSafeInteger(Number(value)) && Number(value) > 0);
const telegramIdInput = union([
  numericTelegramId,
  number().int().positive().safe(),
]);
const telegramAdminCursor = string()
  .regex(/^\d{1,16}$/)
  .refine((value) => Number.isSafeInteger(Number(value)));
const adminListQuery = object({
  cursor: telegramAdminCursor.optional(),
}).strict();
const addBody = object({ telegramId: telegramIdInput }).strict();
const eventQuery = object({
  cursor: string().max(128).optional(),
  limit: string()
    .regex(/^(?:[1-9]|[1-4]\d|50)$/)
    .optional(),
}).strict();

export const authTelegramAdminsRoute = new Hono<AuthEnv>();

const noStore = async (
  c: import("hono").Context<AuthEnv>,
  next: () => Promise<void>,
) => {
  c.header("Cache-Control", "no-store");
  await next();
};
authTelegramAdminsRoute.use(
  "/telegram-admins",
  noStore,
  requireAuth,
  requireSuperAdmin,
);
authTelegramAdminsRoute.use(
  "/telegram-admins/*",
  noStore,
  requireAuth,
  requireSuperAdmin,
);
authTelegramAdminsRoute.use(
  "/management-events",
  noStore,
  requireAuth,
  requireSuperAdmin,
);

authTelegramAdminsRoute.get("/telegram-admins", async (c) => {
  const query = adminListQuery.safeParse(c.req.query());
  if (!query.success) return badRequest(c, "invalid_request");
  return c.json(
    await listTelegramAdmins(
      getDb(c.env),
      c.get("auth"),
      c.env,
      query.data.cursor,
    ),
  );
});

authTelegramAdminsRoute.post("/telegram-admins", async (c) => {
  const body = addBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return badRequest(c, "invalid_request");
  return c.json(
    await addTelegramAdmin(
      getDb(c.env),
      c.get("auth"),
      c.env,
      body.data.telegramId,
    ),
  );
});

authTelegramAdminsRoute.delete("/telegram-admins/:id", async (c) => {
  const id = numericTelegramId.safeParse(c.req.param("id"));
  if (!id.success) return badRequest(c, "invalid_request");
  return c.json(
    await removeTelegramAdmin(getDb(c.env), c.get("auth"), c.env, id.data),
  );
});

authTelegramAdminsRoute.get("/management-events", async (c) => {
  const query = eventQuery.safeParse(c.req.query());
  if (!query.success) return badRequest(c, "invalid_request");
  return c.json(
    await listManagementEvents(
      getDb(c.env),
      c.get("auth"),
      query.data.cursor,
      query.data.limit === undefined ? undefined : Number(query.data.limit),
    ),
  );
});
