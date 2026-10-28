import { demoMastersApi } from "./masters.ts";
import { Hono } from "hono";
import { z } from "zod";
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

const snapshotSchema = z.object({
  date: z.iso.date(),
  supplierId: z.string().trim().min(1).max(64),
  ownerId: z.string().trim().min(1).max(64),
  lotNo: z.string().trim().max(40).nullable(),
  netKg: z.number().positive().max(100_000_000),
  grossKg: z.number().positive().max(100_000_000).nullable(),
  denier: z.string().trim().max(60).nullable(),
  challanNo: z.string().trim().max(60).nullable(),
}) satisfies z.ZodType<RawSnapshot>;
const createSchema = snapshotSchema.extend({
  companyId: z.string().trim().min(1),
});
const companyQuery = z.object({ company: z.string().trim().min(1) });
const challanQuery = companyQuery.extend({
  supplier: z.string().trim().min(1),
  challan: z.string().trim().min(1),
  exclude: z.string().optional(),
});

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
  const day = 86_400_000;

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
  app.get("/api/auth/devices", (c) => c.json({ devices: data.devices }));
  app.get("/api/auth/qr/info", (c) => {
    const info: QrLoginInfo =
      c.req.query("id") === DEMO_LOGIN.id
        ? {
            status: "pending",
            targetName: data.user.name,
            deviceLabel: DEMO_LOGIN.deviceLabel,
          }
        : { status: "not_found", targetName: null, deviceLabel: null };
    return c.json(info);
  });
  app.post("/api/auth/qr/approve", async (c) => {
    const parsed = z
      .union([
        z.object({ code: z.literal(DEMO_LOGIN.code) }).strict(),
        z
          .object({
            id: z.literal(DEMO_LOGIN.id),
            suffix: z.string().length(4),
          })
          .strict(),
      ])
      .safeParse(await c.req.json<unknown>().catch(() => null));
    if (!parsed.success) return c.json({ error: "forbidden" }, 403);
    if (
      "suffix" in parsed.data &&
      parsed.data.suffix !== DEMO_LOGIN.code.slice(-4)
    )
      return c.json({ error: "qr_code_mismatch" }, 400);
    return c.json({
      status: "ok",
      grantedName: data.user.name,
      grantedSelf: true,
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
    return c.body(null, 204);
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
    const parsed = createSchema.safeParse(await c.req.json<unknown>());
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const input = parsed.data;
    const names = resolveNames(input);
    if (
      !names ||
      !data.companies.some((company) => company.id === input.companyId) ||
      (input.grossKg !== null && input.grossKg < input.netKg)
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
                Date.parse(entry.deletedAt) + 30 * day,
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
  app.onError(() =>
    Response.json({ error: "invalid_request" }, { status: 400 }),
  );
  return app;
}
