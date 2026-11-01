import { demoMastersApi } from "./masters.ts";
import { demoJobWorkApi } from "./job-work.ts";
import { Hono } from "hono";
import { z } from "zod";
import {
  RAW_CREATE_OPERATION_SCOPE,
  rawEntryCreateSchema,
  rawEntryInputSchema,
} from "@kataria-syntex/shared/raw-material";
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
  return row;
}

function addVersion(entry: DemoEntry, kind: HistoryKind, byName: string) {
  entry.versions.unshift({
    version: (entry.versions[0]?.version ?? 0) + 1,
    kind,
    byName,
    at: new Date().toISOString(),
    data: snapshotSchema.parse(entry),
  });
}

/** Sample responses for UI review only. Never imported by the production API. */
export function createDemoApi() {
  const data = createDemoRecords();
  const app = new Hono();
  const jobWork = demoJobWorkApi(data);
  app.route("/api/job-work", jobWork.app);
  const receipts = new Map<string, DemoReceipt>();

  const resolveNames = (snapshot: RawSnapshot) => {
    const supplier = data.parties.find(
      (party) => party.id === snapshot.supplierId,
    );
    const company = data.companies.find((row) => row.id === snapshot.ownerId);
    const owner =
      company ?? data.parties.find((party) => party.id === snapshot.ownerId);
    if (!supplier || !owner) return null;
    return {
      supplierName: supplier.name,
      ownerName: owner.name,
      ownerType: company ? ("company" as const) : ("party" as const),
    };
  };

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.get("/api/auth/me", (c) => c.json({ user: data.user }));
  let registrationEnabled = false;
  let ownerProofUntil = 0;
  app.get("/api/auth/config", (c) =>
    c.json({ registrationEnabled, turnstileSiteKey: null }),
  );
  app.post("/api/auth/owner/totp/verify", async (c) => {
    const parsed = z
      .object({ code: z.literal("123456") })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_code" }, 400);
    ownerProofUntil = Date.now() + 300000;
    return c.json({ ok: true, validForSeconds: 300 });
  });
  app.get("/api/auth/registrations", (c) =>
    c.json({ enabled: registrationEnabled }),
  );
  app.put("/api/auth/registrations", async (c) => {
    if (ownerProofUntil <= Date.now())
      return c.json({ error: "recent_totp_required" }, 403);
    const parsed = z
      .object({ enabled: z.boolean() })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    registrationEnabled = parsed.data.enabled;
    return c.json({ enabled: registrationEnabled });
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
        phone: z.string().min(10).max(24),
        role: z.enum(["admin", "packer"]),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    if (data.staff.some((row) => row.phone === parsed.data.phone))
      return c.json({ error: "user_exists" }, 409);
    const row = {
      id: crypto.randomUUID(),
      ...parsed.data,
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
        phone: z.string().min(10).max(24).optional(),
        role: z.enum(["admin", "packer"]).optional(),
        status: z.enum(["active", "disabled"]).optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    const row = data.staff.find((value) => value.id === c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    Object.assign(row, parsed.data, {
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
            targetName: data.staff[0]?.name ?? null,
            deviceLabel: DEMO_LOGIN.deviceLabel,
            purpose: "staff",
            identifier: data.staff[0]?.phone ?? null,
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
    const selected = data.staff.find(
      (row) => row.id === parsed.data.targetUserId && row.status === "active",
    );
    if (!selected) return c.json({ error: "forbidden" }, 403);
    if (
      "suffix" in parsed.data &&
      parsed.data.suffix !== DEMO_LOGIN.code.slice(-4)
    )
      return c.json({ error: "qr_code_mismatch" }, 400);
    return c.json({
      status: "ok",
      grantedTo: selected.id,
      grantedName: selected.name,
      grantedSelf: false,
      ...(parsed.data.claimMethod === "otp" ? { otp: "123456" } : {}),
      delivery: parsed.data.claimMethod === "otp" ? "delivered" : null,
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

  app.route("/api", demoMastersApi(data));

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
    return c.json({ entries });
  });
  app.post("/api/raw-material", async (c) => {
    const operation = readOperation((name) => c.req.header(name));
    const parsed = createSchema.safeParse(await c.req.json<unknown>());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const input = parsed.data;
    if (input.grossKg !== null && input.grossKg < input.netKg)
      return c.json({ error: "invalid_request" }, 400);

    if (operation) {
      const key = `${data.user.id}:${operation.id}`;
      const existing = receipts.get(key);
      const payload = canonicalJson({
        scope: RAW_CREATE_OPERATION_SCOPE,
        payload: input,
      });
      if (existing) {
        if (
          existing.createdAt !== operation.createdAt ||
          existing.scope !== RAW_CREATE_OPERATION_SCOPE ||
          existing.payload !== payload
        )
          throw new DemoOperationError("operation_conflict", 409);
        return c.json({ entry: existing.entry }, 201);
      }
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
      addVersion(entry, "create", data.user.name);
      data.entries.push(entry);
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
    addVersion(entry, "create", data.user.name);
    data.entries.push(entry);
    return c.json({ entry: publicEntry(entry) }, 201);
  });
  app.get("/api/raw-material/operations/:id", (c) => {
    const id = c.req.param("id");
    if (!operationIdSchema.safeParse(id).success || id !== id.toLowerCase())
      return c.json({ error: "invalid_request" }, 400);
    const receipt = receipts.get(`${data.user.id}:${id}`);
    if (!receipt) return c.json({ status: "unknown" });
    return c.json({
      status: "committed",
      scope: receipt.scope,
      createdAt: receipt.createdAt,
      result: { entry: receipt.entry },
    });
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
      (parsed.data.grossKg !== null && parsed.data.grossKg < parsed.data.netKg)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }
    if (!jobWork.canAmend(entry.id, parsed.data))
      return c.json({ error: "stock_already_moved" }, 409);
    Object.assign(entry, parsed.data, names);
    addVersion(entry, "edit", data.user.name);
    return c.json({ entry: publicEntry(entry) });
  });
  app.delete("/api/raw-material/:id", (c) => {
    const entry = data.entries.find(
      (row) => row.id === c.req.param("id") && !row.deletedAt,
    );
    if (!entry) return c.json({ error: "not_found" }, 404);
    entry.deletedAt = new Date().toISOString();
    addVersion(entry, "delete", data.user.name);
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
    if (!jobWork.canAmend(entry.id, version.data))
      return c.json({ error: "stock_already_moved" }, 409);
    Object.assign(entry, version.data, names);
    addVersion(entry, "restore", data.user.name);
    return c.json({ entry: publicEntry(entry) });
  });
  app.get("/api/recycle-bin", (c) => {
    const items: RecycleItem[] = data.entries.flatMap((entry) =>
      entry.deletedAt
        ? [
            {
              entity: "raw_entry" as const,
              id: entry.id,
              title: `${entry.supplierName} · ${entry.netKg} kg`,
              description: `${data.companies.find((company) => company.id === entry.companyId)?.name ?? ""} · Lot ${entry.lotNo ?? "—"}`,
              deletedAt: entry.deletedAt,
              purgeAt: new Date(
                Date.parse(entry.deletedAt) + 30 * DAY,
              ).toISOString(),
            },
          ]
        : [],
    );
    items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    return c.json({ items });
  });
  app.post("/api/recycle-bin/raw_entry/:id/restore", (c) => {
    const entry = data.entries.find(
      (row) => row.id === c.req.param("id") && row.deletedAt,
    );
    if (!entry) return c.json({ error: "not_found" }, 404);
    entry.deletedAt = null;
    addVersion(entry, "restore", data.user.name);
    return c.json({ status: "ok" });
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
