/**
 * Local Dev mode user management, behaving like `src/server/auth/users.ts`.
 * No message is sent and no created code can sign in: Dev mode keeps its one
 * local account. Never imported by production builds.
 */
import { Hono } from "hono";
import {
  ACCESS_AREAS,
  ACCESS_AREA_LABELS,
  ACCESS_LEVEL_LABELS,
  canManageUser,
  NO_ACCESS,
  USER_ROLE_LABELS,
  type StaffAccess,
  type UserRole,
} from "@kataria-syntex/shared/access";
import {
  LOGIN_CODE_ALPHABET,
  LOGIN_CODE_LENGTH,
} from "@kataria-syntex/shared/auth-core";
import {
  profileInputSchema,
  userInputSchema,
  type ManagedUser,
} from "@kataria-syntex/shared/users";
import { formatPhone } from "@kataria-syntex/shared/phone";
import {
  detectIdentifier,
  normalizeEmail,
} from "../../src/server/lib/identifier.ts";
import { fieldChanges, type devHistory, type Fields } from "./history.ts";
import type { DevRecords } from "./records.ts";

const CODE_TTL_MS = 10 * 60_000;

class DevUserError extends Error {
  constructor(
    public status: 400 | 403 | 404 | 409,
    public code: string,
  ) {
    super(code);
  }
}

const identity = (user: ManagedUser): Fields => ({
  Name: user.name,
  Phone: user.phone ? formatPhone(user.phone) : null,
  Email: user.email,
  Role: USER_ROLE_LABELS[user.role],
});

const accessFields = (access: StaffAccess): Fields => ({
  ...Object.fromEntries(
    ACCESS_AREAS.map((area) => [
      ACCESS_AREA_LABELS[area],
      ACCESS_LEVEL_LABELS[access[area]],
    ]),
  ),
  Delete: access.delete ? "On" : "Off",
});

function userChanges(before: ManagedUser | null, after: ManagedUser) {
  const changes = fieldChanges(before ? identity(before) : {}, identity(after));
  if (after.role === "staff")
    changes.push(
      ...fieldChanges(
        accessFields(before?.role === "staff" ? before.access : NO_ACCESS),
        accessFields(after.access),
      ),
    );
  return changes;
}

function createdCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(LOGIN_CODE_LENGTH));
  return Array.from(
    bytes,
    (byte) => LOGIN_CODE_ALPHABET[byte % LOGIN_CODE_ALPHABET.length],
  ).join("");
}

export function devUsersApi(
  data: DevRecords,
  history: ReturnType<typeof devHistory>,
) {
  const app = new Hono();
  app.onError((error, c) => {
    if (error instanceof DevUserError)
      return c.json({ error: error.code }, error.status);
    throw error;
  });

  const log = (
    action: "added" | "edited" | "deleted",
    title: string,
    changes: ReturnType<typeof fieldChanges> = [],
  ) =>
    history.record(data.user.name, [{ area: "users", action, title, changes }]);

  /** The person named in the address, if the session may change them. */
  function target(id: string): ManagedUser {
    const user = data.managedUsers.find((item) => item.id === id);
    if (!user) throw new DevUserError(404, "not_found");
    if (!canManageUser(data.user, user))
      throw new DevUserError(403, "forbidden");
    return user;
  }

  function contact(phone: string | null, email: string | null) {
    const phoneValue = phone?.trim() ? detectIdentifier(phone) : null;
    const emailValue = email?.trim() ? normalizeEmail(email) : null;
    if (
      (phone?.trim() && phoneValue?.type !== "phone") ||
      (email?.trim() && !emailValue)
    )
      throw new DevUserError(400, "invalid_identifier");
    return { phone: phoneValue?.value ?? null, email: emailValue };
  }

  function parse(body: unknown) {
    const parsed = userInputSchema.safeParse(body);
    if (!parsed.success) throw new DevUserError(400, "invalid_request");
    const { phone, email } = parsed.data;
    return { ...parsed.data, ...contact(phone, email) };
  }

  function assertFree(
    input: { phone: string | null; email: string | null },
    id?: string,
  ) {
    const taken = [data.user, ...data.managedUsers].some(
      (user) =>
        user.id !== id &&
        ((input.phone !== null && user.phone === input.phone) ||
          (input.email !== null && user.email === input.email)),
    );
    if (taken) throw new DevUserError(409, "user_identifier_taken");
  }

  /** One active admin must always remain. */
  function assertAnotherAdmin(id: string) {
    const other = data.managedUsers.some(
      (user) =>
        user.id !== id && user.role === "admin" && user.status === "active",
    );
    if (!other) throw new DevUserError(409, "last_admin");
  }

  const storedAccess = (role: UserRole, access: StaffAccess) =>
    role === "staff" ? access : NO_ACCESS;

  app.get("/", (c) =>
    c.json({
      users: data.managedUsers
        .filter((user) => canManageUser(data.user, user))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }),
  );

  app.post("/", async (c) => {
    const input = parse(await c.req.json().catch(() => null));
    if (!canManageUser(data.user, input))
      throw new DevUserError(403, "forbidden");
    assertFree(input);
    const user: ManagedUser = {
      id: crypto.randomUUID(),
      name: input.name,
      phone: input.phone,
      email: input.email,
      role: input.role,
      access: storedAccess(input.role, input.access),
      status: "active",
      authVersion: 1,
      createdAt: new Date().toISOString(),
      lastSeenAt: null,
    };
    data.managedUsers.push(user);
    log("added", `User ${user.name}`, userChanges(null, user));
    return c.json({ user });
  });

  app.put("/me", async (c) => {
    const parsed = profileInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) throw new DevUserError(400, "invalid_request");
    if (data.user.role !== "developer")
      throw new DevUserError(403, "forbidden");
    const { name, phone, email } = parsed.data;
    const next = { name, ...contact(phone, email) };
    assertFree(next, data.user.id);
    const before = { ...data.user, lastSeenAt: null };
    Object.assign(data.user, next);
    const changes = userChanges(before, { ...data.user, lastSeenAt: null });
    if (changes.length) log("edited", `User ${name}`, changes);
    return c.json({ ok: true });
  });

  app.put("/:id", async (c) => {
    const user = target(c.req.param("id"));
    const input = parse(await c.req.json().catch(() => null));
    if (!canManageUser(data.user, input))
      throw new DevUserError(403, "forbidden");
    assertFree(input, user.id);
    if (
      input.role !== "admin" &&
      user.role === "admin" &&
      user.status === "active"
    )
      assertAnotherAdmin(user.id);
    const before = { ...user };
    Object.assign(user, {
      name: input.name,
      phone: input.phone,
      email: input.email,
      role: input.role,
      access: storedAccess(input.role, input.access),
    });
    const changes = userChanges(before, user);
    if (changes.length) {
      user.authVersion += 1;
      log("edited", `User ${user.name}`, changes);
    }
    return c.json({ user });
  });

  for (const [action, blocked] of [
    ["block", true],
    ["unblock", false],
  ] as const) {
    app.post(`/:id/${action}`, (c) => {
      const user = target(c.req.param("id"));
      if ((user.status === "disabled") === blocked) return c.json({ user });
      if (blocked && user.role === "admin") assertAnotherAdmin(user.id);
      user.status = blocked ? "disabled" : "active";
      if (blocked) {
        user.authVersion += 1;
        delete data.managedDevices[user.id];
      }
      log("edited", `User ${user.name}`, [
        {
          field: "Status",
          before: blocked ? "Active" : "Blocked",
          after: blocked ? "Blocked" : "Active",
        },
      ]);
      return c.json({ user });
    });
  }

  app.post("/:id/reset", (c) => {
    const user = target(c.req.param("id"));
    user.authVersion += 1;
    delete data.managedDevices[user.id];
    log("edited", `User ${user.name}`, [
      { field: "Sign-in", before: null, after: "Signed out everywhere" },
    ]);
    return c.json({ ok: true });
  });

  app.post("/:id/code", (c) => {
    const user = target(c.req.param("id"));
    if (user.status === "disabled") throw new DevUserError(409, "user_blocked");
    log("added", `Sign-in code for ${user.name}`);
    return c.json({
      code: createdCode(),
      expiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    });
  });

  app.get("/:id/devices", (c) => {
    const user = target(c.req.param("id"));
    return c.json({ devices: data.managedDevices[user.id] ?? [] });
  });

  app.delete("/:id/devices/:deviceId", (c) => {
    const user = target(c.req.param("id"));
    const devices = data.managedDevices[user.id] ?? [];
    const index = devices.findIndex(
      (device) => device.id === c.req.param("deviceId"),
    );
    const device = devices[index];
    if (!device) throw new DevUserError(404, "not_found");
    devices.splice(index, 1);
    log("deleted", `Device ${device.label} of ${user.name}`);
    return c.json({ ok: true });
  });

  return app;
}
