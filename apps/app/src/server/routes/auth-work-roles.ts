import { Hono } from "hono";
import { uuid } from "zod";
import {
  workRoleInputSchema,
  workRoleUpdateInputSchema,
} from "@kataria-syntex/shared/work-role";
import { requireSuperAdmin } from "../auth/permissions";
import { requireAuth } from "../auth/session";
import {
  createWorkRole,
  listWorkRoles,
  updateWorkRole,
} from "../auth/work-roles";
import { getDb } from "../lib/db";
import { badRequest, type AuthEnv } from "./auth-shared";

const id = uuid().toLowerCase();

export const authWorkRolesRoute = new Hono<AuthEnv>();

authWorkRolesRoute.use("/work-roles/*", requireAuth, requireSuperAdmin);
authWorkRolesRoute.use("/work-roles", requireAuth, requireSuperAdmin);

authWorkRolesRoute.get("/work-roles", async (c) =>
  c.json({ roles: await listWorkRoles(getDb(c.env), c.get("auth")) }),
);

authWorkRolesRoute.post("/work-roles", async (c) => {
  const body = workRoleInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!body.success) return badRequest(c, "invalid_request");
  const role = await createWorkRole(getDb(c.env), c.get("auth"), body.data);
  return c.json({ role }, 201);
});

authWorkRolesRoute.patch("/work-roles/:id", async (c) => {
  const target = id.safeParse(c.req.param("id"));
  const body = workRoleUpdateInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!target.success || !body.success) return badRequest(c, "invalid_request");
  const role = await updateWorkRole(
    getDb(c.env),
    c.get("auth"),
    target.data,
    body.data,
  );
  return c.json({ role });
});
