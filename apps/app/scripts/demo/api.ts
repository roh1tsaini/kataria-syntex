import { demoSearchApi } from "./search.ts";
import { demoOverviewApi } from "./overview.ts";
import { demoOperationRegisters } from "./operation-registers.ts";
import { demoMastersApi } from "./masters.ts";
import { demoPvcTubesApi } from "./pvc-tubes.ts";
import { demoJobWorkApi } from "./job-work.ts";
import { demoOrdersApi } from "./orders.ts";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  selectRawEntries,
  summarizeReceiptWeights,
} from "@kataria-syntex/app-core";
import {
  readRegisterCursor,
  readScopedCursor,
  registerScope,
  registerWords,
  REGISTER_BATCH,
} from "../../src/server/lib/register-read.ts";
import { z } from "zod";
import {
  RAW_CREATE_OPERATION_SCOPE,
  rawEntryCreateSchema,
  rawEntryInputSchema,
  rawEntrySchema,
} from "@kataria-syntex/shared/raw-material";
import {
  RAW_STOCK_CHECK_OPERATION_SCOPE,
  RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
  buildRawQualityStockGroups,
  fmtDay,
  fmtKg,
  rawQualityStockReportSchema,
  rawRegisterCriteriaSchema,
  rawStockActionResultSchema,
  rawStockEvidencePageSchema,
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
  recycleBinCriteriaSchema,
  recycleBinCursorSchema,
  telegramAdministratorSchema,
  type RecycleBinCriteria,
  type RecycleBinCursor,
  type ManagementEvent,
  type TelegramAdministrator,
} from "@kataria-syntex/shared";
import type {
  HistoryKind,
  HistoryPayload,
  QrLoginInfo,
  RawEntry,
  RawSnapshot,
  RecycleItem,
} from "@kataria-syntex/shared";
import {
  createDemoRecords,
  DEMO_LOGIN,
  type DemoEntry,
} from "./content/records.ts";
import { normalizePhone } from "../../src/server/lib/phone.ts";
import {
  workRoleInputSchema,
  workRoleUpdateInputSchema,
} from "@kataria-syntex/shared";

const snapshotSchema = rawEntryInputSchema satisfies z.ZodType<RawSnapshot>;
const createSchema = rawEntryCreateSchema;
const companyQuery = z.object({ company: z.string().trim().min(1) });
const challanQuery = companyQuery.extend({
  supplier: z.string().trim().min(1),
  challan: z.string().trim().min(1),
  exclude: z.string().optional(),
});
const operationIdSchema = z.uuid();
const DAY = 86_400_000;
const RECEIPT_LIMIT = 64;

type DemoReceipt = {
  userId: string;
  id: string;
  createdAt: string;
  scope: string;
  payload: string;
  entry: RawEntry;
};

type DemoStockOperation = {
  createdAt: string;
  expiresAt: number;
  scope: string;
  payload: string;
  result: unknown;
};

class DemoOperationError extends Error {
  constructor(
    public code:
      "operation_invalid" | "operation_conflict" | "operation_expired",
    public status: number,
  ) {
    super(code);
  }
}

function canonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

/** The server hashes canonical JSON; the demo compares the same shape. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

/** Both headers absent keeps the plain create path. */
function readOperation(
  header: (name: string) => string | undefined,
): { id: string; createdAt: string } | null {
  const id = header("x-operation-id");
  const createdAt = header("x-operation-created-at");
  if (id === undefined && createdAt === undefined) return null;
  if (
    id === undefined ||
    createdAt === undefined ||
    !operationIdSchema.safeParse(id).success ||
    id !== id.toLowerCase() ||
    !canonicalTimestamp(createdAt)
  )
    throw new DemoOperationError("operation_invalid", 400);
  const time = Date.parse(createdAt);
  const now = Date.now();
  if (time < now - DAY || time > now + 60_000)
    throw new DemoOperationError("operation_expired", 409);
  return { id, createdAt };
}

function publicEntry(entry: DemoEntry): RawEntry {
  const { companyId, deletedAt, versions, ...row } = entry;
  void companyId;
  void deletedAt;
  void versions;
  return rawEntrySchema.parse(row);
}

function addVersion(
  entry: DemoEntry,
  kind: HistoryKind,
  byName: string,
  before: RawSnapshot | null,
) {
  entry.versions.unshift({
    version: (entry.versions[0]?.version ?? 0) + 1,
    kind,
    byName,
    at: new Date().toISOString(),
    data: snapshotSchema.parse(entry),
    before,
  });
}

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
  const jobWork = demoJobWorkApi(data);
  const orders = demoOrdersApi(data);
  app.route("/api/overview", demoOverviewApi({ data, orders, jobWork }));
  app.route("/api/job-work", jobWork.app);
  app.route("/api/orders", orders.app);
  const receipts = new Map<string, DemoReceipt>();
  const stockOperations = new Map<string, DemoStockOperation>();
  const operationKey = (id: string) => `${data.user.id}:${id}`;
  const pruneStockOperations = () => {
    const now = Date.now();
    for (const [key, operation] of stockOperations)
      if (operation.expiresAt <= now) stockOperations.delete(key);
  };
  const stockOperationPayload = (scope: string, payload: unknown) =>
    canonicalJson({ scope, payload });

  const resolveNames = (snapshot: RawSnapshot) => {
    const sender = snapshot.supplierId
      ? data.parties.find((party) => party.id === snapshot.supplierId)
      : null;
    const company = data.companies.find((row) => row.id === snapshot.ownerId);
    const owner =
      company ?? data.parties.find((party) => party.id === snapshot.ownerId);
    if ((snapshot.supplierId !== null && !sender) || !owner) return null;
    return {
      supplierName: sender?.name ?? null,
      ownerName: owner.name,
      ownerType: company ? ("company" as const) : ("party" as const),
    };
  };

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

  const masters = demoMastersApi(data);
  const operations = demoOperationRegisters(data, jobWork, masters.save);
  app.route(
    "/api/search",
    demoSearchApi({ data, orders, jobWork, operations }),
  );
  app.route("/api", masters.app);
  app.route("/api", operations.app);
  app.route("/api/pvc-tubes", demoPvcTubesApi(data));

  app.get("/api/raw-material/challan-check", (c) => {
    const parsed = challanQuery.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const query = parsed.data;
    const match = data.entries.find(
      (entry) =>
        !entry.deletedAt &&
        entry.companyId === query.company &&
        entry.supplierId === query.supplier &&
        entry.id !== query.exclude &&
        entry.challanNo?.trim().toLowerCase() === query.challan.toLowerCase(),
    );
    return c.json({ found: Boolean(match), date: match?.date ?? null });
  });
  app.get("/api/raw-material", (c) => {
    const parsed = companyQuery.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const entries = data.entries
      .filter(
        (entry) => !entry.deletedAt && entry.companyId === parsed.data.company,
      )
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          b.createdAt.localeCompare(a.createdAt),
      )
      .map(publicEntry);
    return c.json({
      entries,
      stock: jobWork.stockForCompany(parsed.data.company),
    });
  });
  app.get("/api/raw-material/register", async (c) => {
    const parsed = rawRegisterCriteriaSchema.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const criteria = parsed.data;
    const scope = await registerScope(
      { userId: data.user.id, permissionVersion: data.user.permissionVersion },
      "raw-material",
      criteria,
    );
    const cursor = readRegisterCursor(c.req.query("cursor"), scope);
    if (cursor === null) return c.json({ error: "invalid_request" }, 400);
    const all = data.entries
      .filter(
        (entry) => !entry.deletedAt && entry.companyId === criteria.company,
      )
      .map(publicEntry);
    const matching = selectRawEntries(
      all.filter(
        (entry) =>
          (!criteria.first || entry.date >= criteria.first) &&
          (!criteria.last || entry.date <= criteria.last),
      ),
      criteria.q ?? "",
      {
        supplierId: criteria.supplier ?? "",
        ownerId: criteria.owner ?? "",
        denier: criteria.denier ?? "",
        period: "all",
      },
      { key: criteria.sort, direction: criteria.direction },
    );
    const reverse = cursor?.edge === "prev";
    const foundIndex = cursor
      ? matching.findIndex((entry) => entry.id === cursor.id)
      : -1;
    const end = reverse
      ? Math.max(0, foundIndex)
      : Math.min(
          matching.length,
          (foundIndex === -1 ? 0 : foundIndex + 1) + REGISTER_BATCH,
        );
    const start = reverse
      ? Math.max(0, end - REGISTER_BATCH)
      : foundIndex === -1
        ? 0
        : foundIndex + 1;
    const entries = matching.slice(start, end);
    const stock = jobWork.stockForCompany(criteria.company);
    const first = entries[0];
    const last = entries.at(-1);
    const names = (pairs: (readonly [string | null, string | null])[]) =>
      [...new Map(pairs)].flatMap(([id, name]) =>
        id && name ? [{ id, name }] : [],
      );
    return c.json({
      entries,
      stock: Object.fromEntries(
        entries.map((entry) => [entry.id, stock[entry.id]]),
      ),
      summary: {
        ...summarizeReceiptWeights(matching),
        count: matching.length,
        total: all.length,
        supplierCount: new Set(
          matching.flatMap((entry) =>
            entry.supplierId ? [entry.supplierId] : [],
          ),
        ).size,
      },
      facets: cursor
        ? undefined
        : {
            suppliers: names(
              all.map((entry) => [entry.supplierId, entry.supplierName]),
            ),
            owners: names(all.map((entry) => [entry.ownerId, entry.ownerName])),
            deniers: [
              ...new Set(
                all.flatMap((entry) => (entry.denier ? [entry.denier] : [])),
              ),
            ],
          },
      nextCursor:
        last && end < matching.length
          ? {
              scope,
              id: last.id,
              date: last.date,
              createdAt: last.createdAt,
              value: last[criteria.sort],
            }
          : null,
      prevCursor:
        first && start > 0
          ? {
              scope,
              id: first.id,
              date: first.date,
              createdAt: first.createdAt,
              value: first[criteria.sort],
              edge: "prev" as const,
            }
          : null,
    });
  });
  app.get("/api/raw-material/quality-stock", (c) => {
    const parsed = companyQuery.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const stock = jobWork.stockForCompany(parsed.data.company);
    const groups = buildRawQualityStockGroups(
      data.entries.flatMap((entry) => {
        if (entry.deletedAt || entry.companyId !== parsed.data.company)
          return [];
        const summary = stock[entry.id];
        if (!summary) return [];
        const row = publicEntry(entry);
        return [
          {
            entryId: row.id,
            entryKind: row.entryKind,
            date: row.date,
            lotNo: row.lotNo,
            supplierName: row.supplierName,
            challanNo: row.challanNo,
            doNo: row.doNo,
            invoiceNo: row.invoiceNo,
            denier: row.denier,
            ownerId: row.ownerId,
            ownerType: row.ownerType,
            ownerName: row.ownerName,
            stock: summary,
          },
        ];
      }),
    );
    return c.json(rawQualityStockReportSchema.parse({ groups }));
  });
  app.get("/api/raw-material/:id", (c) => {
    const companyId = c.req.query("company");
    if (!companyId) return c.json({ error: "invalid_request" }, 400);
    const row = data.entries.find(
      (entry) =>
        entry.id === c.req.param("id") &&
        entry.companyId === companyId &&
        !entry.deletedAt,
    );
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json({
      entry: publicEntry(row),
      stock: jobWork.stockForCompany(companyId)[row.id],
    });
  });
  app.post("/api/raw-material", async (c) => {
    const operation = readOperation((name) => c.req.header(name));
    const parsed = createSchema.safeParse(await c.req.json<unknown>());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const input = parsed.data;
    if (
      input.grossKg !== null &&
      input.netKg !== null &&
      input.grossKg < input.netKg
    )
      return c.json({ error: "invalid_request" }, 400);

    if (operation) {
      const key = `${data.user.id}:${operation.id}`;
      pruneStockOperations();
      const existing = receipts.get(key);
      const payload = stockOperationPayload(RAW_CREATE_OPERATION_SCOPE, input);
      if (existing) {
        if (
          existing.createdAt !== operation.createdAt ||
          existing.scope !== RAW_CREATE_OPERATION_SCOPE ||
          existing.payload !== payload
        )
          throw new DemoOperationError("operation_conflict", 409);
        return c.json({ entry: existing.entry }, 201);
      }
      if (stockOperations.has(key))
        throw new DemoOperationError("operation_conflict", 409);
      const names = resolveNames(input);
      if (
        !names ||
        !data.companies.some((company) => company.id === input.companyId)
      )
        return c.json({ error: "invalid_request" }, 400);
      const entry: DemoEntry = {
        ...input,
        ...names,
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        deletedAt: null,
        versions: [],
      };
      addVersion(entry, "create", data.user.name, null);
      data.entries.push(entry);
      jobWork.registerEntry(entry.id);
      receipts.set(key, {
        userId: data.user.id,
        id: operation.id,
        createdAt: operation.createdAt,
        scope: RAW_CREATE_OPERATION_SCOPE,
        payload,
        entry: publicEntry(entry),
      });
      while (receipts.size > RECEIPT_LIMIT) {
        const oldest = receipts.keys().next().value;
        if (oldest === undefined) break;
        receipts.delete(oldest);
      }
      return c.json({ entry: publicEntry(entry) }, 201);
    }

    const names = resolveNames(input);
    if (
      !names ||
      !data.companies.some((company) => company.id === input.companyId)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const entry: DemoEntry = {
      ...input,
      ...names,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      deletedAt: null,
      versions: [],
    };
    addVersion(entry, "create", data.user.name, null);
    data.entries.push(entry);
    jobWork.registerEntry(entry.id);
    return c.json({ entry: publicEntry(entry) }, 201);
  });
  app.get("/api/raw-material/operations/:id", (c) => {
    const id = c.req.param("id");
    if (!operationIdSchema.safeParse(id).success || id !== id.toLowerCase())
      return c.json({ error: "invalid_request" }, 400);
    pruneStockOperations();
    const key = operationKey(id);
    const receipt = receipts.get(key);
    if (receipt)
      return c.json({
        status: "committed",
        scope: receipt.scope,
        createdAt: receipt.createdAt,
        result: { entry: receipt.entry },
      });
    const operation = stockOperations.get(key);
    if (!operation) return c.json({ status: "unknown" });
    return c.json({
      status: "committed",
      scope: operation.scope,
      createdAt: operation.createdAt,
      result: rawStockActionResultSchema.parse(operation.result),
    });
  });
  app.get("/api/raw-material/:id/stock", (c) => {
    const entryId = c.req.param("id");
    if (!data.entries.some((entry) => entry.id === entryId))
      return c.json({ error: "not_found" }, 404);
    const parsed = z
      .object({
        beforeRevision: z.coerce
          .number()
          .int()
          .positive()
          .max(Number.MAX_SAFE_INTEGER)
          .optional(),
      })
      .strict()
      .safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    c.header("Cache-Control", "no-store");
    return c.json(
      rawStockEvidencePageSchema.parse(
        jobWork.evidencePage(entryId, parsed.data.beforeRevision),
      ),
    );
  });
  app.post("/api/raw-material/:id/physical-check", async (c) => {
    const operation = readOperation((name) => c.req.header(name));
    if (!operation) return c.json({ error: "invalid_request" }, 400);
    const entryId = c.req.param("id");
    const parsed = rawStockPhysicalCheckInputSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    c.header("Cache-Control", "no-store");
    pruneStockOperations();
    const key = operationKey(operation.id);
    if (receipts.has(key))
      throw new DemoOperationError("operation_conflict", 409);
    const payload = stockOperationPayload(RAW_STOCK_CHECK_OPERATION_SCOPE, {
      entryId,
      ...parsed.data,
    });
    const existing = stockOperations.get(key);
    if (existing) {
      if (
        existing.createdAt !== operation.createdAt ||
        existing.scope !== RAW_STOCK_CHECK_OPERATION_SCOPE ||
        existing.payload !== payload
      )
        throw new DemoOperationError("operation_conflict", 409);
      return c.json(rawStockActionResultSchema.parse(existing.result));
    }
    if (!data.entries.some((entry) => entry.id === entryId && !entry.deletedAt))
      return c.json({ error: "not_found" }, 404);
    const result = jobWork.applyPhysicalCheck(entryId, parsed.data);
    if (!result) return c.json({ error: "stock_revision_conflict" }, 409);
    const saved = rawStockActionResultSchema.parse(result);
    const now = Date.now();
    stockOperations.set(key, {
      createdAt: operation.createdAt,
      expiresAt: Math.max(now, Date.parse(operation.createdAt)) + 30 * DAY,
      scope: RAW_STOCK_CHECK_OPERATION_SCOPE,
      payload,
      result: saved,
    });
    return c.json(saved);
  });
  app.post("/api/raw-material/:id/weight-correction", async (c) => {
    const operation = readOperation((name) => c.req.header(name));
    if (!operation) return c.json({ error: "invalid_request" }, 400);
    const entryId = c.req.param("id");
    const parsed = rawStockWeightCorrectionInputSchema.safeParse(
      await c.req.json<unknown>().catch(() => null),
    );
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    c.header("Cache-Control", "no-store");
    pruneStockOperations();
    const key = operationKey(operation.id);
    if (receipts.has(key))
      throw new DemoOperationError("operation_conflict", 409);
    const payload = stockOperationPayload(
      RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
      { entryId, ...parsed.data },
    );
    const existing = stockOperations.get(key);
    if (existing) {
      if (
        existing.createdAt !== operation.createdAt ||
        existing.scope !== RAW_WEIGHT_CORRECTION_OPERATION_SCOPE ||
        existing.payload !== payload
      )
        throw new DemoOperationError("operation_conflict", 409);
      return c.json(rawStockActionResultSchema.parse(existing.result));
    }
    const entry = data.entries.find(
      (row) => row.id === entryId && !row.deletedAt,
    );
    if (!entry) return c.json({ error: "not_found" }, 404);
    if (
      jobWork.stockSummary(entryId).stockRevision !==
      parsed.data.expectedRevision
    )
      return c.json({ error: "stock_revision_conflict" }, 409);
    if (
      entry.netKg === parsed.data.netKg &&
      entry.grossKg === parsed.data.grossKg &&
      entry.tareKg === parsed.data.tareKg
    )
      return c.json({ error: "invalid_request" }, 400);
    const before = snapshotSchema.parse(entry);
    const result = jobWork.applyWeightCorrection(entryId, parsed.data);
    if (!result) return c.json({ error: "stock_revision_conflict" }, 409);
    addVersion(entry, "edit", data.user.name, before);
    const saved = rawStockActionResultSchema.parse(result);
    const now = Date.now();
    stockOperations.set(key, {
      createdAt: operation.createdAt,
      expiresAt: Math.max(now, Date.parse(operation.createdAt)) + 30 * DAY,
      scope: RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
      payload,
      result: saved,
    });
    return c.json(saved);
  });
  app.put("/api/raw-material/:id", async (c) => {
    const entry = data.entries.find(
      (row) => row.id === c.req.param("id") && !row.deletedAt,
    );
    if (!entry) return c.json({ error: "not_found" }, 404);
    const parsed = snapshotSchema.safeParse(await c.req.json<unknown>());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const names = resolveNames(parsed.data);
    if (
      !names ||
      (parsed.data.grossKg !== null &&
        parsed.data.netKg !== null &&
        parsed.data.grossKg < parsed.data.netKg)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const editError = jobWork.ordinaryEditError(entry.id, parsed.data);
    if (editError) return c.json({ error: editError }, 409);
    const before = snapshotSchema.parse(entry);
    Object.assign(entry, parsed.data, names);
    jobWork.advanceStockRevision(entry.id);
    addVersion(entry, "edit", data.user.name, before);
    return c.json({ entry: publicEntry(entry) });
  });
  app.delete("/api/raw-material/:id", (c) => {
    const entry = data.entries.find(
      (row) => row.id === c.req.param("id") && !row.deletedAt,
    );
    if (!entry) return c.json({ error: "not_found" }, 404);
    if (operations.hasRawBatchAllocation(entry.id)) {
      return c.json({ error: "stock_already_moved" }, 409);
    }
    const before = snapshotSchema.parse(entry);
    entry.deletedAt = new Date().toISOString();
    jobWork.advanceStockRevision(entry.id);
    addVersion(entry, "delete", data.user.name, before);
    return c.body(null, 204);
  });
  app.get("/api/raw-material/:id/history", (c) => {
    const entry = data.entries.find((row) => row.id === c.req.param("id"));
    if (!entry) return c.json({ error: "not_found" }, 404);
    return c.json({
      versions: entry.versions,
      companyNames: Object.fromEntries(
        data.companies.map((row) => [row.id, row.name]),
      ),
      partyNames: Object.fromEntries(
        data.parties.map((row) => [row.id, row.name]),
      ),
    } satisfies HistoryPayload);
  });
  app.post("/api/raw-material/:id/versions/:version/restore", (c) => {
    const entry = data.entries.find(
      (row) => row.id === c.req.param("id") && !row.deletedAt,
    );
    const version = entry?.versions.find(
      (row) => String(row.version) === c.req.param("version"),
    );
    if (!entry || !version) return c.json({ error: "not_found" }, 404);
    const names = resolveNames(version.data);
    if (!names) return c.json({ error: "invalid_request" }, 400);
    const editError = jobWork.ordinaryEditError(entry.id, version.data);
    if (editError) return c.json({ error: editError }, 409);
    const before = snapshotSchema.parse(entry);
    Object.assign(entry, version.data, names);
    jobWork.advanceStockRevision(entry.id);
    addVersion(entry, "restore", data.user.name, before);
    return c.json({ entry: publicEntry(entry) });
  });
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
    const retained = (id: string) =>
      jobWork.hasEvidence(id) || jobWork.hasIssuedSend(id);
    const allItems: RecycleItem[] = data.entries.flatMap((entry) =>
      entry.deletedAt &&
      (Date.parse(entry.deletedAt) > cutoff || retained(entry.id))
        ? [
            {
              entity: "raw_entry" as const,
              id: entry.id,
              title:
                entry.entryKind === "opening_stock"
                  ? entry.lotNo
                    ? `Opening stock · Lot ${entry.lotNo}`
                    : "Opening stock"
                  : entry.lotNo
                    ? `${entry.supplierName ?? "No sender recorded"} · Lot ${entry.lotNo}`
                    : (entry.supplierName ?? "Raw material receipt"),
              description: `${entry.netKg === null ? "kg unknown" : `${fmtKg(entry.netKg)} kg`} · entered ${fmtDay(entry.date)}`,
              companyName:
                data.companies.find((company) => company.id === entry.companyId)
                  ?.name ?? null,
              deletedAt: entry.deletedAt,
              purgeAt: retained(entry.id)
                ? null
                : new Date(
                    Date.parse(entry.deletedAt) + 30 * DAY,
                  ).toISOString(),
            },
          ]
        : [],
    );
    allItems.push(...orders.recycleItems(), ...operations.recycleItems());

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
  app.post("/api/recycle-bin/raw_entry/:id/restore", (c) => {
    const entry = data.entries.find(
      (row) =>
        row.id === c.req.param("id") &&
        row.deletedAt &&
        (Date.parse(row.deletedAt) > Date.now() - 30 * DAY ||
          jobWork.hasEvidence(row.id) ||
          jobWork.hasIssuedSend(row.id)),
    );
    if (!entry) return c.json({ error: "not_found" }, 404);
    entry.deletedAt = null;
    jobWork.advanceStockRevision(entry.id);
    addVersion(entry, "restore", data.user.name, null);
    return c.json({ status: "restored" });
  });
  app.post("/api/recycle-bin/order/:id/restore", (c) => {
    if (!orders.restore(c.req.param("id")))
      return c.json({ error: "not_found" }, 404);
    return c.json({ status: "restored" });
  });

  app.all("/api/auth/*", (c) => c.json({ error: "forbidden" }, 403));
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((error) => {
    if (error instanceof DemoOperationError)
      return Response.json(
        {
          error:
            error.code === "operation_invalid" ? "invalid_request" : error.code,
        },
        { status: error.status },
      );
    return Response.json({ error: "invalid_request" }, { status: 400 });
  });
  return app;
}
