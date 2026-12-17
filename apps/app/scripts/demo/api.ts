import { demoSearchApi } from "./search.ts";
import { demoOverviewApi } from "./overview.ts";
import { demoOperationRegisters } from "./operation-registers.ts";
import { demoMastersApi } from "./masters.ts";
import { demoOrdersApi } from "./orders.ts";
import { demoAnalysisApi } from "./analysis.ts";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  readScopedCursor,
  registerScope,
  registerWords,
  REGISTER_BATCH,
} from "../../src/server/lib/register-read.ts";
import { z } from "zod";
import {
  recycleBinCriteriaSchema,
  recycleBinCursorSchema,
  telegramAdministratorSchema,
  formatOrderNumber,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type ManagementEvent,
  type TelegramAdministrator,
  type QrLoginInfo,
  type RecycleItem,
} from "@kataria-syntex/shared";
import { createDemoRecords, DEMO_LOGIN } from "./content/records.ts";
import { normalizePhone } from "../../src/server/lib/phone.ts";
import {
  workRoleInputSchema,
  workRoleUpdateInputSchema,
} from "@kataria-syntex/shared";

const DAY = 86_400_000;

/** Sample responses for UI review only. Never imported by the production API. */
export function createDemoApi() {
  const data = createDemoRecords();
  const app = new Hono();
  app.use("/api/*", async (c, next) => {
    if (
      c.req.path !== "/api/health" &&
      c.req.path !== "/api/auth/config" &&
      c.req.path !== "/api/auth/demo/session" &&
      getCookie(c, "demo-signed-out") === "1"
    )
      return c.json({ error: "unauthorized" }, 401);
    await next();
  });
  // Signing out ends the sample session in this browser, the same as a real
  // revoked session. Reopening the sample workspace starts a fresh one.
  app.post("/api/auth/logout", (c) => {
    setCookie(c, "demo-signed-out", "1", {
      httpOnly: true,
      sameSite: "Lax",
      path: "/api",
    });
    return c.json({ ok: true });
  });
  app.post("/api/auth/demo/session", (c) => {
    deleteCookie(c, "demo-signed-out", { path: "/api" });
    return c.json({ ok: true });
  });
  const masters = demoMastersApi(data);
  let findOrder:
    ((id: string) => { companyId: string; orderNo: string } | null) | null =
    null;
  const operations = demoOperationRegisters(
    data,
    masters.save,
    (id) => findOrder?.(id) ?? null,
  );
  const orders = demoOrdersApi(data, operations);
  findOrder = (id) => {
    const order = orders.findOrder(id);
    return order
      ? { companyId: order.companyId, orderNo: formatOrderNumber(order.number) }
      : null;
  };
  app.route("/api/overview", demoOverviewApi({ data, orders, operations }));
  app.route("/api/orders", orders.app);

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/auth/me", (c) => c.json({ user: data.user }));
  let ownerProofUntil = 0;
  const recordManagementEvent = (
    action: ManagementEvent["action"],
    subjectId: string,
  ) => {
    data.managementEvents.unshift({
      id: crypto.randomUUID(),
      actorSource: "session",
      actorId: data.user.id,
      ownerUserId: data.user.id,
      action,
      subjectId,
      at: new Date().toISOString(),
    });
  };
  app.get("/api/auth/config", (c) => c.json({ turnstileSiteKey: null }));
  app.post("/api/auth/owner/totp/verify", async (c) => {
    const parsed = z
      .object({ code: z.literal("123456") })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_code" }, 400);
    ownerProofUntil = Date.now() + 300000;
    return c.json({ ok: true, validForSeconds: 300 });
  });
  app.get("/api/auth/staff-login/codes", (c) =>
    c.json({ codes: [], nextCursor: null }),
  );
  app.get("/api/auth/telegram-admins", (c) => {
    const parsed = z
      .object({
        cursor: telegramAdministratorSchema.shape.telegramId.optional(),
      })
      .strict()
      .safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const primaryOwnerId = data.primaryTelegramOwnerId;
    const rows = data.telegramAdmins
      .filter(
        (row) =>
          row.telegramId !== primaryOwnerId &&
          (parsed.data.cursor === undefined ||
            row.telegramId > parsed.data.cursor),
      )
      .sort((a, b) => a.telegramId.localeCompare(b.telegramId));
    const page = rows.slice(0, 50);
    return c.json({
      admins: page,
      primaryOwnerId,
      nextCursor: rows.length > 50 ? (page.at(-1)?.telegramId ?? null) : null,
    });
  });
  app.get("/api/auth/management-events", (c) => {
    const parsed = z
      .object({ cursor: z.string().max(128).optional() })
      .strict()
      .safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const rows = [...data.managementEvents].sort(
      (a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id),
    );
    const cursorIndex = parsed.data.cursor
      ? rows.findIndex((row) => row.id === parsed.data.cursor)
      : -1;
    if (parsed.data.cursor && cursorIndex < 0)
      return c.json({ error: "invalid_request" }, 400);
    const remaining = rows.slice(cursorIndex + 1);
    const items = remaining.slice(0, 50);
    return c.json({
      items,
      nextCursor: remaining.length > 50 ? (items.at(-1)?.id ?? null) : null,
    });
  });
  app.post("/api/auth/telegram-admins", async (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "recent_totp_required" }, 403);
    const parsed = z
      .object({
        telegramId: telegramAdministratorSchema.shape.telegramId,
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (
      !parsed.success ||
      parsed.data.telegramId === data.primaryTelegramOwnerId
    )
      return c.json({ error: "invalid_request" }, 400);
    const at = new Date().toISOString();
    const existing = data.telegramAdmins.find(
      (row) => row.telegramId === parsed.data.telegramId,
    );
    if (existing) {
      Object.assign(existing, { enabled: true, updatedAt: at });
    } else {
      const admin: TelegramAdministrator = {
        telegramId: parsed.data.telegramId,
        enabled: true,
        createdAt: at,
        updatedAt: at,
      };
      data.telegramAdmins.push(admin);
    }
    recordManagementEvent("admin.add", parsed.data.telegramId);
    return c.json({ ok: true });
  });
  app.delete("/api/auth/telegram-admins/:id", (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "recent_totp_required" }, 403);
    const parsedId = telegramAdministratorSchema.shape.telegramId.safeParse(
      c.req.param("id"),
    );
    if (!parsedId.success || parsedId.data === data.primaryTelegramOwnerId)
      return c.json({ error: "invalid_request" }, 400);
    const admin = data.telegramAdmins.find(
      (row) => row.telegramId === parsedId.data,
    );
    if (admin)
      Object.assign(admin, {
        enabled: false,
        updatedAt: new Date().toISOString(),
      });
    recordManagementEvent("admin.remove", parsedId.data);
    return c.json({ ok: true });
  });
  app.get("/api/auth/work-roles", (c) => c.json({ roles: data.workRoles }));
  app.post("/api/auth/work-roles", async (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "recent_totp_required" }, 403);
    const parsed = workRoleInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    if (
      data.workRoles.some(
        (role) => role.name.toLowerCase() === parsed.data.name.toLowerCase(),
      )
    )
      return c.json({ error: "operation_conflict" }, 409);
    const at = new Date().toISOString();
    const role = {
      ...parsed.data,
      id: crypto.randomUUID(),
      version: 1,
      createdAt: at,
      updatedAt: at,
      createdBy: data.user.id,
      updatedBy: data.user.id,
    };
    data.workRoles.push(role);
    return c.json({ role }, 201);
  });
  app.patch("/api/auth/work-roles/:id", async (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "recent_totp_required" }, 403);
    const parsed = workRoleUpdateInputSchema.safeParse(
      await c.req.json().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const role = data.workRoles.find((row) => row.id === c.req.param("id"));
    if (!role) return c.json({ error: "not_found" }, 404);
    if (
      role.version !== parsed.data.version ||
      data.workRoles.some(
        (other) =>
          other.id !== role.id &&
          other.name.toLowerCase() === parsed.data.name.toLowerCase(),
      )
    )
      return c.json({ error: "operation_conflict" }, 409);
    Object.assign(role, parsed.data, {
      version: role.version + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: data.user.id,
    });
    for (const person of data.staff)
      if (person.workRoleId === role.id) person.workRoleName = role.name;
    return c.json({ role });
  });
  app.get("/api/auth/staff", (c) => {
    const cursor = c.req.query("cursor");
    const rows = [...data.staff]
      .sort((a, b) => a.id.localeCompare(b.id))
      .filter((row) => !cursor || row.id > cursor);
    return c.json({
      staff: rows.slice(0, 50),
      nextCursor: rows.length > 50 ? (rows[49]?.id ?? null) : null,
    });
  });
  app.post("/api/auth/staff", async (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "recent_totp_required" }, 403);
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(60),
        username: z
          .string()
          .trim()
          .min(3)
          .max(32)
          .regex(/^[A-Za-z][A-Za-z0-9._-]*$/),
        phone: z
          .string()
          .min(10)
          .max(24)
          .regex(/^[+()\d\s.-]+$/),
        email: z.string().trim().max(200).email().nullable().optional(),
        workRoleId: z.string().uuid(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const phone = normalizePhone(parsed.data.phone);
    if (!phone) return c.json({ error: "invalid_identifier" }, 400);
    const username = parsed.data.username.toLowerCase();
    const email = parsed.data.email?.toLowerCase() ?? null;
    const workRole = data.workRoles.find(
      (role) => role.id === parsed.data.workRoleId,
    );
    if (!workRole) return c.json({ error: "invalid_request" }, 400);
    if (
      data.staff.some(
        (row) =>
          row.phone === phone ||
          row.username === username ||
          (email !== null && row.email === email),
      )
    )
      return c.json({ error: "invalid_request" }, 409);
    const row = {
      id: crypto.randomUUID(),
      ...parsed.data,
      phone,
      email,
      username,
      role: "staff" as const,
      workRoleName: workRole.name,
      status: "active" as const,
      permissionVersion: 1,
    };
    data.staff.push(row);
    return c.json({ id: row.id }, 201);
  });
  app.patch("/api/auth/staff/:id", async (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "recent_totp_required" }, 403);
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(60).optional(),
        username: z
          .string()
          .trim()
          .min(3)
          .max(32)
          .regex(/^[A-Za-z][A-Za-z0-9._-]*$/)
          .optional(),
        phone: z
          .string()
          .min(10)
          .max(24)
          .regex(/^[+()\d\s.-]+$/)
          .optional(),
        email: z.string().trim().max(200).email().nullable().optional(),
        workRoleId: z.string().uuid().optional(),
        status: z.enum(["active", "disabled"]).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    const row = data.staff.find((value) => value.id === c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const workRole =
      parsed.data.workRoleId === undefined
        ? null
        : data.workRoles.find((role) => role.id === parsed.data.workRoleId);
    if (parsed.data.workRoleId !== undefined && !workRole)
      return c.json({ error: "invalid_request" }, 400);
    const phone =
      parsed.data.phone === undefined
        ? undefined
        : normalizePhone(parsed.data.phone);
    if (parsed.data.phone !== undefined && !phone)
      return c.json({ error: "invalid_identifier" }, 400);
    const username = parsed.data.username?.toLowerCase();
    const email = parsed.data.email?.toLowerCase();
    if (
      data.staff.some(
        (other) =>
          other.id !== row.id &&
          ((phone !== undefined && other.phone === phone) ||
            (username !== undefined && other.username === username) ||
            (email != null && other.email === email)),
      )
    )
      return c.json({ error: "invalid_request" }, 409);
    Object.assign(row, parsed.data, {
      ...(workRole ? { workRoleName: workRole.name } : {}),
      ...(phone !== undefined ? { phone } : {}),
      ...(username !== undefined ? { username } : {}),
      ...(email !== undefined ? { email } : {}),
      permissionVersion: row.permissionVersion + 1,
    });
    return c.json({ ok: true });
  });
  app.get("/api/auth/staff/:id/devices", (c) =>
    c.json({ devices: [], nextCursor: null }),
  );
  app.get("/api/auth/devices", (c) => c.json({ devices: data.devices }));
  app.get("/api/auth/qr/info", (c) => {
    const requestedCode = c.req
      .query("code")
      ?.replace(/[\s-]/g, "")
      .toUpperCase();
    const info: QrLoginInfo =
      c.req.query("id") === DEMO_LOGIN.id ||
      requestedCode === DEMO_LOGIN.code.replace(/-/g, "")
        ? {
            status: "pending",
            targetName: data.user.name,
            deviceLabel: DEMO_LOGIN.deviceLabel,
            purpose: "owner",
            ownerProofReady: true,
            identifier: data.user.phone,
            requestedName: null,
          }
        : { status: "not_found", targetName: null, deviceLabel: null };
    return c.json(info);
  });
  app.post("/api/auth/qr/approve", async (c) => {
    const parsed = z
      .union([
        z
          .object({
            code: z.literal(DEMO_LOGIN.code),
            targetUserId: z.string(),
            claimMethod: z.enum(["qr", "otp"]).optional(),
          })
          .strict(),
        z
          .object({
            id: z.literal(DEMO_LOGIN.id),
            suffix: z.string().length(4),
            targetUserId: z.string(),
            claimMethod: z.enum(["qr", "otp"]).optional(),
          })
          .strict(),
      ])
      .safeParse(await c.req.json<unknown>().catch(() => null));
    if (!parsed.success) return c.json({ error: "forbidden" }, 403);
    if (
      parsed.data.targetUserId !== data.user.id ||
      parsed.data.claimMethod === "otp"
    )
      return c.json({ error: "forbidden" }, 403);
    if (
      "suffix" in parsed.data &&
      parsed.data.suffix !== DEMO_LOGIN.code.slice(-4)
    )
      return c.json({ error: "qr_code_mismatch" }, 400);
    return c.json({
      status: "ok",
      grantedTo: data.user.id,
      grantedName: data.user.name,
      grantedSelf: true,
      delivery: null,
    });
  });
  app.delete("/api/auth/devices/:id", (c) => {
    const index = data.devices.findIndex(
      (device) => device.id === c.req.param("id"),
    );
    const device = data.devices[index];
    if (!device) return c.json({ error: "not_found" }, 404);
    if (device.isCurrent) return c.json({ error: "forbidden" }, 403);
    data.devices.splice(index, 1);
    return c.json({ ok: true, revokedCurrent: false });
  });

  app.route("/api/search", demoSearchApi({ data, orders, operations }));
  app.route("/api/analysis", demoAnalysisApi({ data, operations, orders }));
  app.route("/api", masters.app);
  app.route("/api", operations.app);
  app.get("/api/recycle-bin", async (c) => {
    const parsed = recycleBinCriteriaSchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const criteria = parsed.data;
    const scope = await registerScope(
      { userId: data.user.id, permissionVersion: data.user.permissionVersion },
      "recycle-bin",
      criteria,
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      recycleBinCursorSchema,
    );
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);

    const nowMs = Date.now();
    const cutoff = nowMs - 30 * DAY;
    const weekUpper = nowMs - (30 - 7) * DAY;
    const allItems: RecycleItem[] = [
      ...orders.recycleItems(),
      ...operations.recycleItems(),
    ];

    const words = registerWords(criteria.q);
    const compare = (
      a: RecycleItem,
      b: RecycleItem,
      sort: RecycleBinCriteria["sort"],
      direction: RecycleBinCriteria["direction"],
    ) => {
      const dir = direction === "asc" ? 1 : -1;
      let cmp = 0;
      if (sort === "purgeAt") {
        if (
          a.purgeAt !== b.purgeAt &&
          (a.purgeAt === null || b.purgeAt === null)
        )
          return a.purgeAt === null ? 1 : -1;
        cmp = (a.purgeAt ?? "").localeCompare(b.purgeAt ?? "");
      } else if (sort === "title") {
        cmp = a.title.toLowerCase().localeCompare(b.title.toLowerCase());
      } else {
        cmp = a.deletedAt.localeCompare(b.deletedAt);
      }
      return (
        dir * cmp ||
        b.deletedAt.localeCompare(a.deletedAt) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      );
    };

    const matching = allItems
      .filter((item) => {
        if (criteria.deletedAfter && item.deletedAt < criteria.deletedAfter)
          return false;
        if (criteria.deletedBefore && item.deletedAt > criteria.deletedBefore)
          return false;
        if (
          criteria.deadline === "week" &&
          (item.purgeAt === null ||
            Date.parse(item.deletedAt) <= cutoff ||
            Date.parse(item.deletedAt) > weekUpper)
        ) {
          return false;
        }
        if (words.length) {
          const text = `${item.title} ${item.description}`.toLowerCase();
          if (!words.every((word) => text.includes(word))) return false;
        }
        return true;
      })
      .sort((a, b) => compare(a, b, criteria.sort, criteria.direction));

    const reverse = Boolean(cursor && cursor.edge === "prev");
    const cursorRef: RecycleItem | null = cursor
      ? {
          entity: cursor.entity,
          id: cursor.id,
          title: typeof cursor.value === "string" ? cursor.value : "",
          description: "",
          companyName: null,
          deletedAt: cursor.deletedAt,
          purgeAt: criteria.sort === "purgeAt" ? (cursor.value ?? null) : null,
        }
      : null;
    const windowItems = cursorRef
      ? matching.filter((item) => {
          const ord = compare(
            item,
            cursorRef,
            criteria.sort,
            criteria.direction,
          );
          return reverse ? ord < 0 : ord > 0;
        })
      : matching;
    const sliced = reverse
      ? windowItems.slice(-(REGISTER_BATCH + 1))
      : windowItems.slice(0, REGISTER_BATCH + 1);
    const hasMore = sliced.length > REGISTER_BATCH;
    const items = reverse
      ? sliced.slice(-REGISTER_BATCH)
      : sliced.slice(0, REGISTER_BATCH);
    const first = items[0];
    const last = items.at(-1);
    const makeCursor = (
      item: RecycleItem,
      edge?: "prev",
    ): RecycleBinCursor => ({
      scope,
      entity: item.entity,
      id: item.id,
      deletedAt: item.deletedAt,
      ...(criteria.sort === "deletedAt"
        ? {}
        : {
            value:
              criteria.sort === "title"
                ? item.title.toLowerCase()
                : item.purgeAt,
          }),
      ...(edge ? { edge } : {}),
    });

    return c.json({
      items,
      summary: {
        count: matching.length,
        total: allItems.length,
      },
      nextCursor:
        (reverse ? Boolean(last) : hasMore && Boolean(last)) && last
          ? makeCursor(last)
          : null,
      prevCursor:
        (reverse
          ? hasMore && Boolean(first)
          : Boolean(cursor) && Boolean(first)) && first
          ? makeCursor(first, "prev")
          : null,
    });
  });
  app.post("/api/recycle-bin/order/:id/restore", (c) => {
    if (!orders.restore(c.req.param("id")))
      return c.json({ error: "not_found" }, 404);
    return c.json({ status: "restored" });
  });

  app.all("/api/auth/*", (c) => c.json({ error: "forbidden" }, 403));
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError(() =>
    Response.json({ error: "invalid_request" }, { status: 400 }),
  );
  return app;
}
