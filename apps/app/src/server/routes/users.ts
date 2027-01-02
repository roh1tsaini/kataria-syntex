/**
 * User management for the app, as the contract in shared/users describes it.
 * The developer manages admins and staff, an admin manages staff.
 */
import { Hono } from "hono";
import { uuid } from "zod";
import { canManageUser, USER_ROLES } from "@kataria-syntex/shared/access";
import type { AuthUser } from "@kataria-syntex/shared/auth-core";
import {
  profileInputSchema,
  userInputSchema,
  type ManagedUser,
} from "@kataria-syntex/shared/users";
import { requireManager } from "../auth/access";
import { AuthorizationError } from "../auth/errors";
import type { Manager } from "../auth/management";
import { requireAuth, type Actor } from "../auth/session";
import {
  createUser,
  createUserCode,
  getUser,
  lastSeenByUser,
  listUserDevices,
  listUsers,
  resetUser,
  revokeUserDevice,
  setUserBlocked,
  updateUser,
} from "../auth/users";
import { apiError } from "../lib/api-error";
import { getDb, type Database } from "../lib/db";
import { deliver } from "../lib/delivery/index";
import { dropPrintLines } from "../print/client";
import { afterResponse, type AuthEnv } from "./auth-shared";

const userId = uuid().toLowerCase();

const appManager = (auth: Actor): Manager => ({ source: "app", auth });

async function managed(db: Database, user: AuthUser): Promise<ManagedUser> {
  const seen = await lastSeenByUser(db, [user.id]);
  return { ...user, lastSeenAt: seen.get(user.id) ?? null };
}

export const usersRoute = new Hono<AuthEnv>();
usersRoute.use("*", requireAuth, requireManager);

usersRoute.get("/", async (c) => {
  const auth = c.get("auth");
  const db = getDb(c.env);
  const roles = USER_ROLES.filter((role) => canManageUser(auth, { role }));
  const [list, seen] = await Promise.all([
    listUsers(db, roles),
    lastSeenByUser(db),
  ]);
  return c.json({
    users: list.map((user) => ({
      ...user,
      lastSeenAt: seen.get(user.id) ?? null,
    })),
  });
});

usersRoute.post("/", async (c) => {
  const body = userInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return apiError(c, "invalid_request", 400);
  const user = await createUser(
    getDb(c.env),
    appManager(c.get("auth")),
    body.data,
  );
  return c.json({ user: { ...user, lastSeenAt: null } });
});

/** Nobody else can change the developer's account, so it is their own here. */
usersRoute.put("/me", async (c) => {
  const body = profileInputSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!body.success) return apiError(c, "invalid_request", 400);
  const auth = c.get("auth");
  await updateUser(getDb(c.env), appManager(auth), auth.userId, body.data);
  await dropPrintLines(c.env, { userId: auth.userId });
  return c.json({ ok: true });
});

usersRoute.put("/:id", async (c) => {
  const id = userId.safeParse(c.req.param("id"));
  const body = userInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!id.success || !body.success) return apiError(c, "invalid_request", 400);
  const db = getDb(c.env);
  const user = await updateUser(
    db,
    appManager(c.get("auth")),
    id.data,
    body.data,
  );
  await dropPrintLines(c.env, { userId: id.data });
  return c.json({ user: await managed(db, user) });
});

for (const [action, blocked] of [
  ["block", true],
  ["unblock", false],
] as const) {
  usersRoute.post(`/:id/${action}`, async (c) => {
    const id = userId.safeParse(c.req.param("id"));
    if (!id.success) return apiError(c, "invalid_request", 400);
    const db = getDb(c.env);
    const user = await setUserBlocked(
      db,
      appManager(c.get("auth")),
      id.data,
      blocked,
    );
    await dropPrintLines(c.env, { userId: id.data });
    return c.json({ user: await managed(db, user) });
  });
}

usersRoute.post("/:id/reset", async (c) => {
  const id = userId.safeParse(c.req.param("id"));
  if (!id.success) return apiError(c, "invalid_request", 400);
  await resetUser(getDb(c.env), appManager(c.get("auth")), id.data);
  await dropPrintLines(c.env, { userId: id.data });
  return c.json({ ok: true });
});

usersRoute.post("/:id/code", async (c) => {
  const id = userId.safeParse(c.req.param("id"));
  if (!id.success) return apiError(c, "invalid_request", 400);
  const auth = c.get("auth");
  const { user, issued } = await createUserCode(
    getDb(c.env),
    appManager(auth),
    id.data,
    c.env.TOTP_ENCRYPTION_KEY,
  );
  // Every code reaches Telegram, also one shown on this screen.
  afterResponse(
    c,
    deliver(c.env, {
      kind: "created-code",
      person: user,
      code: issued.code,
      expiresAt: issued.expiresAt,
      createdBy: auth.name,
    }),
  );
  return c.json(issued);
});

/** Reading a person's devices needs the same right as changing them. */
async function manageable(db: Database, auth: Actor, id: string) {
  const user = await getUser(db, id);
  if (!canManageUser(auth, user)) throw new AuthorizationError();
  return user;
}

usersRoute.get("/:id/devices", async (c) => {
  const id = userId.safeParse(c.req.param("id"));
  if (!id.success) return apiError(c, "invalid_request", 400);
  const db = getDb(c.env);
  await manageable(db, c.get("auth"), id.data);
  return c.json({ devices: await listUserDevices(db, id.data) });
});

usersRoute.delete("/:id/devices/:deviceId", async (c) => {
  const id = userId.safeParse(c.req.param("id"));
  const deviceId = userId.safeParse(c.req.param("deviceId"));
  if (!id.success || !deviceId.success)
    return apiError(c, "invalid_request", 400);
  await revokeUserDevice(
    getDb(c.env),
    appManager(c.get("auth")),
    id.data,
    deviceId.data,
  );
  await dropPrintLines(c.env, { deviceId: deviceId.data });
  return c.json({ ok: true });
});
