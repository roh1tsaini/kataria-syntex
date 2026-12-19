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
  LOGIN_OTP_LENGTH,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type ManagementEvent,
  type TelegramAdministrator,
  type QrLoginInfo,
  type RecycleItem,
  type AuthSessionPayload,
  type LoginCodesPage,
  type LoginStartResult,
  type OwnerProofStartResult,
  type OwnerProofVerifyResult,
  type QrApproveOutcome,
  type QrClaimResult,
  type QrLoginStartResult,
  type StaffDevice,
} from "@kataria-syntex/shared";
import {
  createDemoRecords,
  DEMO_CODE,
  DEMO_LOGIN,
  DEMO_TOKEN,
} from "./content/records.ts";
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
  // Pre-authentication paths stay reachable after sign-out: the same set the
  // client treats as login flows, where a wrong code never ends a session.
  const openPaths = new Set([
    "/api/health",
    "/api/auth/config",
    "/api/auth/demo/session",
    "/api/auth/login/start",
    "/api/auth/login/claim",
    "/api/auth/qr/start",
    "/api/auth/qr/status",
  ]);
  app.use("/api/*", async (c, next) => {
    if (!openPaths.has(c.req.path) && getCookie(c, "demo-signed-out") === "1")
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
  // Unified code login: one flow for every role. The start answer is the same
  // generic challenge for every identifier, so it reveals neither existence
  // nor role. The sample workspace holds one account and one well-known code,
  // which keeps every demo code prompt drivable without a delivery channel.
  const loginCodeSchema = z.string().length(LOGIN_OTP_LENGTH).regex(/^\d+$/);
  const loginChallenges = new Map<
    string,
    { claimSecret: string; ticket: string; expiresAt: number }
  >();
  app.post("/api/auth/login/start", async (c) => {
    const parsed = z
      .object({
        identifier: z.string().trim().min(1).max(200),
        requestId: z.string().min(1).max(64),
        claimSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        turnstileToken: z.string().max(2048).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const expiresAt = Date.now() + 300_000;
    const ticket = crypto.randomUUID();
    loginChallenges.set(parsed.data.requestId, {
      claimSecret: parsed.data.claimSecret,
      ticket,
      expiresAt,
    });
    const result: LoginStartResult = {
      requestId: parsed.data.requestId,
      expiresAt: new Date(expiresAt).toISOString(),
      ticket,
    };
    return c.json(result);
  });
  app.post("/api/auth/login/claim", async (c) => {
    const parsed = z
      .object({
        requestId: z.string().min(1).max(64),
        claimSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        code: loginCodeSchema,
        ticket: z.string().min(1).max(1400),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const challenge = loginChallenges.get(parsed.data.requestId);
    // One generic credential failure covers a stale request, a wrong secret
    // or ticket, an expired challenge and a wrong code, so the answer never
    // says which part failed.
    if (
      !challenge ||
      challenge.expiresAt <= Date.now() ||
      challenge.claimSecret !== parsed.data.claimSecret ||
      challenge.ticket !== parsed.data.ticket ||
      parsed.data.code !== DEMO_CODE
    )
      return c.json({ error: "invalid_code" }, 401);
    loginChallenges.delete(parsed.data.requestId);
    deleteCookie(c, "demo-signed-out", { path: "/api" });
    const payload: AuthSessionPayload = { user: data.user, token: DEMO_TOKEN };
    return c.json(payload);
  });
  // The owner's protected code view lists live staff codes only; owner codes
  // are delivered privately and never appear here.
  app.get("/api/auth/login/codes", (c) => {
    const parsed = z
      .object({ cursor: z.string().max(128).optional() })
      .strict()
      .safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const now = Date.now();
    const rows = data.loginCodes
      .filter((row) => Date.parse(row.expiresAt) > now)
      .sort((a, b) => a.requestId.localeCompare(b.requestId))
      .filter(
        (row) => !parsed.data.cursor || row.requestId > parsed.data.cursor,
      );
    const page = rows.slice(0, 50);
    const result: LoginCodesPage = {
      codes: page,
      nextCursor: rows.length > 50 ? (page.at(-1)?.requestId ?? null) : null,
    };
    return c.json(result);
  });
  // Owner step-up proof: start sends a fresh code to the owner only, verify
  // checks it and stamps the session as recently proven.
  app.post("/api/auth/owner/proof/start", (c) => {
    const result: OwnerProofStartResult = {
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      delivery: "delivered",
    };
    return c.json(result);
  });
  app.post("/api/auth/owner/proof/verify", async (c) => {
    const parsed = z
      .object({ code: loginCodeSchema })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    if (parsed.data.code !== DEMO_CODE)
      return c.json({ error: "invalid_code" }, 400);
    ownerProofUntil = Date.now() + 300_000;
    const result: OwnerProofVerifyResult = { ok: true, validForSeconds: 300 };
    return c.json(result);
  });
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
      return c.json({ error: "owner_proof_required" }, 403);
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
      return c.json({ error: "owner_proof_required" }, 403);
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
      return c.json({ error: "owner_proof_required" }, 403);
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
      return c.json({ error: "owner_proof_required" }, 403);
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
  app.patch("/api/auth/staff/:id", async (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "owner_proof_required" }, 403);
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
  // Staff devices: each staff member's signed-in devices, keyed by staff id.
  // The demo seeds one device for the stock manager so the owner can review
  // the list and revoke flow, while the packing operator starts with none so
  // the empty state is honest demo data too; revocation marks the device
  // revoked, matching the production shape where the row stays visible with
  // a revokedAt timestamp.
  const staffDevices = new Map<string, StaffDevice[]>([
    [
      "22222222-2222-4222-8222-222222222222",
      [
        {
          id: "d2222222-2222-4222-8222-222222222222",
          label: "Factory computer",
          platform: "desktop",
          lastSeenAt: new Date(Date.now() - 7_200_000).toISOString(),
          revokedAt: null,
        },
      ],
    ],
  ]);
  app.get("/api/auth/staff/:id/devices", (c) => {
    const target = z.string().uuid().safeParse(c.req.param("id"));
    if (!target.success) return c.json({ error: "invalid_request" }, 400);
    const row = data.staff.find((value) => value.id === target.data);
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json({
      devices: staffDevices.get(target.data) ?? [],
      nextCursor: null,
    });
  });
  app.post("/api/auth/staff/:id/reset-access", (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "owner_proof_required" }, 403);
    const target = z.string().uuid().safeParse(c.req.param("id"));
    if (!target.success) return c.json({ error: "invalid_request" }, 400);
    const row = data.staff.find((value) => value.id === target.data);
    if (!row) return c.json({ error: "not_found" }, 404);
    row.permissionVersion += 1;
    recordManagementEvent("staff.reset", target.data);
    return c.json({ ok: true });
  });
  app.delete("/api/auth/staff/:id/devices/:deviceId", (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "owner_proof_required" }, 403);
    const target = z.string().uuid().safeParse(c.req.param("id"));
    if (!target.success) return c.json({ error: "invalid_request" }, 400);
    const device = z.string().uuid().safeParse(c.req.param("deviceId"));
    if (!device.success) return c.json({ error: "invalid_request" }, 400);
    const row = data.staff.find((value) => value.id === target.data);
    if (!row) return c.json({ error: "not_found" }, 404);
    const devices = staffDevices.get(target.data) ?? [];
    const index = devices.findIndex((value) => value.id === device.data);
    if (index === -1) return c.json({ error: "not_found" }, 404);
    devices[index] = {
      ...devices[index],
      revokedAt: new Date().toISOString(),
    };
    recordManagementEvent("device.revoke", device.data);
    return c.json({ ok: true, revokedCurrent: false });
  });
  app.get("/api/auth/devices", (c) => c.json({ devices: data.devices }));
  // QR sign-in: one flow for every role, and the client never chooses a
  // purpose. The sample workspace keeps one standing request that the approve
  // screen looks up and approves while the waiting side polls for the decision.
  let qrApproved = false;
  // The standing sample request stays open for the whole review session.
  const qrExpiresAt = Date.now() + 30 * DAY;
  const normalizeQrCode = (value: string) =>
    value.replace(/[\s-]/g, "").toUpperCase();
  const demoQrCode = normalizeQrCode(DEMO_LOGIN.code);
  app.post("/api/auth/qr/start", async (c) => {
    const parsed = z
      .object({
        identifier: z.string().trim().min(1).max(200).optional(),
        turnstileToken: z.string().max(2048).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const result: QrLoginStartResult = {
      code: DEMO_LOGIN.code,
      claimSecret: DEMO_LOGIN.claimSecret,
      payload: `${new URL(c.req.url).origin}/login/scan/${DEMO_LOGIN.id}`,
      expiresAt: new Date(qrExpiresAt).toISOString(),
      ticket: DEMO_LOGIN.ticket,
    };
    return c.json(result);
  });
  app.get("/api/auth/qr/info", (c) => {
    const parsed = z
      .union([
        z.object({ id: z.string().min(1) }).strict(),
        z.object({ code: z.string().min(1) }).strict(),
      ])
      .safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const found =
      ("id" in parsed.data && parsed.data.id === DEMO_LOGIN.id) ||
      ("code" in parsed.data &&
        normalizeQrCode(parsed.data.code) === demoQrCode);
    let info: QrLoginInfo;
    if (!found) {
      info = { status: "not_found", targetName: null, deviceLabel: null };
    } else if (qrExpiresAt <= Date.now()) {
      info = { status: "expired", targetName: null, deviceLabel: null };
    } else {
      info = {
        status: qrApproved ? "approved" : "pending",
        targetName: data.user.name,
        deviceLabel: DEMO_LOGIN.deviceLabel,
        purpose: "owner",
        requestedName: null,
        identifier: data.user.phone,
      };
    }
    return c.json(info);
  });
  app.post("/api/auth/qr/approve", async (c) => {
    const parsed = z
      .union([
        z
          .object({
            id: z.string().min(1),
            suffix: z.string().min(1).max(8),
          })
          .strict(),
        z.object({ code: z.string().min(1).max(64) }).strict(),
      ])
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const ref = parsed.data;
    const found =
      "code" in ref
        ? normalizeQrCode(ref.code) === demoQrCode
        : ref.id === DEMO_LOGIN.id;
    if (!found) return c.json({ error: "qr_code_invalid" }, 400);
    if ("suffix" in ref && ref.suffix !== DEMO_LOGIN.code.slice(-4))
      return c.json({ error: "qr_code_mismatch" }, 400);
    if (qrExpiresAt <= Date.now())
      return c.json({ error: "qr_code_expired" }, 400);
    if (qrApproved) return c.json({ error: "qr_already_approved" }, 409);
    qrApproved = true;
    const outcome: QrApproveOutcome = {
      grantedTo: data.user.id,
      grantedName: data.user.name,
      grantedSelf: true,
    };
    return c.json(outcome);
  });
  app.post("/api/auth/qr/status", async (c) => {
    const parsed = z
      .object({
        code: z.string().min(1).max(64),
        claimSecret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        ticket: z.string().min(1).max(1400),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    // A wrong code, claim secret or ticket is one generic credential failure.
    if (
      normalizeQrCode(parsed.data.code) !== demoQrCode ||
      parsed.data.claimSecret !== DEMO_LOGIN.claimSecret ||
      parsed.data.ticket !== DEMO_LOGIN.ticket
    )
      return c.json({ error: "invalid_code" }, 401);
    let result: QrClaimResult;
    if (qrExpiresAt <= Date.now()) {
      result = { status: "expired" };
    } else if (!qrApproved) {
      result = { status: "pending" };
    } else {
      deleteCookie(c, "demo-signed-out", { path: "/api" });
      result = { status: "ok", user: data.user, token: DEMO_TOKEN };
    }
    return c.json(result);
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
