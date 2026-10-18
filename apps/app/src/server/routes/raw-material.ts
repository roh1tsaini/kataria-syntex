import { Hono } from "hono";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";

import type {
  HistoryKind,
  HistoryPayload,
  OwnerType,
  RawEntry,
  RawSnapshot,
} from "@kataria-syntex/shared";

import { batches, companies, history, parties, rawEntries } from "../db/schema";
import { requireAuth } from "../auth/session";
import { apiError } from "../lib/api-error";
import { getDb, runBatch, type Db } from "../lib/db";
import { toIso } from "../lib/datetime";
import { listVersions, versionStatement } from "../lib/history";
import { parseTags, withTag } from "../lib/tags";
import { generateId } from "../lib/token";
import { readJson } from "../lib/validate";
import type { AuthEnv } from "./auth-shared";
import type { BatchItem } from "drizzle-orm/batch";

const idSchema = z.string().min(1).max(64);
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)));
const weightSchema = z
  .number()
  .refine((v) => Number.isFinite(v) && v > 0 && v <= 100_000_000);
const optionalWeight = weightSchema
  .nullish()
  .transform((v) => (v === undefined || v === null ? null : v));
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const entrySchema = z.object({
  companyId: idSchema,
  date: dateSchema,
  supplierId: idSchema,
  ownerId: idSchema,
  lotNo: optionalText(40),
  netKg: weightSchema,
  grossKg: optionalWeight,
  denier: optionalText(60),
  challanNo: optionalText(60),
});
const updateSchema = entrySchema.omit({ companyId: true });
const listQuerySchema = z.object({ company: idSchema });
const checkQuerySchema = z.object({
  company: idSchema,
  supplier: idSchema,
  challan: z.string().trim().min(1).max(60),
  exclude: z.string().max(64).optional(),
});

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

const joined = {
  id: rawEntries.id,
  date: rawEntries.date,
  supplierId: rawEntries.supplierId,
  supplierName: parties.name,
  grossKg: rawEntries.grossKg,
  challanNo: rawEntries.supplierChallanNo,
  batchId: rawEntries.batchId,
  lotNo: batches.lotNo,
  netKg: batches.kg,
  denier: batches.denier,
  ownerId: batches.ownerId,
  createdAt: rawEntries.createdAt,
};

type JoinedRow = {
  id: string;
  date: string;
  supplierId: string;
  supplierName: string;
  grossKg: number | null;
  challanNo: string | null;
  batchId: string;
  lotNo: string | null;
  netKg: number;
  denier: string | null;
  ownerId: string;
  createdAt: string;
};

function toSnapshot(row: JoinedRow): RawSnapshot {
  return {
    date: row.date,
    supplierId: row.supplierId,
    ownerId: row.ownerId,
    lotNo: row.lotNo,
    netKg: row.netKg,
    grossKg: row.grossKg,
    denier: row.denier,
    challanNo: row.challanNo,
  };
}

/** Owner ids resolve against companies first, parties second. */
async function resolveOwner(
  db: Db,
  ownerId: string,
): Promise<{ type: OwnerType; name: string } | null> {
  const companyRows = await db
    .select({ name: companies.name })
    .from(companies)
    .where(eq(companies.id, ownerId));
  const company = companyRows[0];
  if (company) return { type: "company", name: company.name };
  const partyRows = await db
    .select({ name: parties.name })
    .from(parties)
    .where(eq(parties.id, ownerId));
  const party = partyRows[0];
  if (party) return { type: "party", name: party.name };
  return null;
}

function toEntry(
  row: JoinedRow,
  owner: { type: OwnerType; name: string },
): RawEntry {
  return {
    id: row.id,
    date: row.date,
    supplierId: row.supplierId,
    supplierName: row.supplierName,
    ownerId: row.ownerId,
    ownerType: owner.type,
    ownerName: owner.name,
    lotNo: row.lotNo,
    netKg: row.netKg,
    grossKg: row.grossKg,
    denier: row.denier,
    challanNo: row.challanNo,
    createdAt: row.createdAt,
  };
}

/** One live entry, shaped for the client — null when it is missing or binned. */
async function readEntry(db: Db, id: string): Promise<RawEntry | null> {
  const rows = await db
    .select(joined)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .innerJoin(parties, eq(parties.id, rawEntries.supplierId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const row = rows[0];
  if (!row) return null;
  const owner = await resolveOwner(db, row.ownerId);
  return owner ? toEntry(row, owner) : null;
}

export const rawMaterialRoute = new Hono<AuthEnv>();
rawMaterialRoute.use("*", requireAuth);

// ── The register — the active company's entries, newest first ──────────────

rawMaterialRoute.get("/", async (c) => {
  const parsed = listQuerySchema.safeParse({ company: c.req.query("company") });
  if (!parsed.success) return apiError(c, "invalid_request", 400);
  const db = getDb(c.env.DB);

  const rows = await db
    .select(joined)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .innerJoin(parties, eq(parties.id, rawEntries.supplierId))
    .where(
      and(
        isNull(rawEntries.deletedAt),
        eq(batches.companyId, parsed.data.company),
      ),
    )
    .orderBy(desc(rawEntries.date), desc(rawEntries.createdAt));

  const ownerIds = [...new Set(rows.map((row) => row.ownerId))];
  const owners = new Map<string, { type: OwnerType; name: string }>();
  if (ownerIds.length > 0) {
    const companyRows = await db
      .select({ id: companies.id, name: companies.name })
      .from(companies)
      .where(inArray(companies.id, ownerIds));
    for (const row of companyRows) {
      owners.set(row.id, { type: "company", name: row.name });
    }
    const rest = ownerIds.filter((id) => !owners.has(id));
    if (rest.length > 0) {
      const partyRows = await db
        .select({ id: parties.id, name: parties.name })
        .from(parties)
        .where(inArray(parties.id, rest));
      for (const row of partyRows) {
        owners.set(row.id, { type: "party", name: row.name });
      }
    }
  }

  const entries = rows.flatMap((row) => {
    const owner = owners.get(row.ownerId);
    return owner ? [toEntry(row, owner)] : [];
  });
  return c.json({ entries });
});

// ── Duplicate challan check — checked live while the form is open ──────────

rawMaterialRoute.get("/challan-check", async (c) => {
  const parsed = checkQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return apiError(c, "invalid_request", 400);
  const { company, supplier, challan, exclude } = parsed.data;
  const db = getDb(c.env.DB);
  const rows = await db
    .select({ date: rawEntries.date })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .where(
      and(
        isNull(rawEntries.deletedAt),
        eq(batches.companyId, company),
        eq(rawEntries.supplierId, supplier),
        sql`UPPER(TRIM(${rawEntries.supplierChallanNo})) = ${challan.trim().toUpperCase()}`,
        exclude ? ne(rawEntries.id, exclude) : undefined,
      ),
    )
    .orderBy(desc(rawEntries.date))
    .limit(1);
  const row = rows[0];
  return c.json({ found: row !== undefined, date: row?.date ?? null });
});

// ── Create ─────────────────────────────────────────────────────────────────

rawMaterialRoute.post("/", async (c) => {
  const body = await readJson(c.req, entrySchema);
  if (!body) return apiError(c, "invalid_request", 400);

  const netKg = round3(body.netKg);
  const grossKg = body.grossKg === null ? null : round3(body.grossKg);
  if (grossKg !== null && grossKg < netKg) {
    return apiError(c, "invalid_request", 400, { field: "grossKg" });
  }

  const db = getDb(c.env.DB);
  const companyRows = await db
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, body.companyId), isNull(companies.deletedAt)));
  if (!companyRows[0]) {
    return apiError(c, "invalid_request", 400, { field: "companyId" });
  }
  const supplierRows = await db
    .select({ id: parties.id, tags: parties.tags })
    .from(parties)
    .where(eq(parties.id, body.supplierId));
  const supplier = supplierRows[0];
  if (!supplier) {
    return apiError(c, "invalid_request", 400, { field: "supplierId" });
  }
  const owner = await resolveOwner(db, body.ownerId);
  if (!owner) {
    return apiError(c, "invalid_request", 400, { field: "ownerId" });
  }

  const entryId = generateId();
  const batchId = generateId();
  const now = toIso(new Date());
  const snapshot: RawSnapshot = {
    date: body.date,
    supplierId: body.supplierId,
    ownerId: body.ownerId,
    lotNo: body.lotNo,
    netKg,
    grossKg,
    denier: body.denier,
    challanNo: body.challanNo,
  };

  const statements: BatchItem<"sqlite">[] = [
    db.insert(batches).values({
      id: batchId,
      lotNo: body.lotNo,
      companyId: body.companyId,
      ownerId: body.ownerId,
      ownerType: owner.type,
      holderId: body.companyId,
      holderType: "factory",
      stage: "raw",
      denier: body.denier,
      kg: netKg,
      createdAt: now,
      updatedAt: now,
    }),
    db.insert(rawEntries).values({
      id: entryId,
      batchId,
      date: body.date,
      supplierId: body.supplierId,
      grossKg,
      supplierChallanNo: body.challanNo,
      createdAt: now,
      updatedAt: now,
    }),
    versionStatement(db, {
      entity: "raw_entry",
      recordId: entryId,
      kind: "create",
      data: snapshot,
      userId: c.get("auth").userId,
    }),
  ];
  // First purchase from a party tags it as a supplier — "system tags by use".
  const supplierTags = parseTags(supplier.tags);
  const tags = withTag(supplierTags, "supplier");
  if (tags !== supplierTags) {
    statements.splice(
      2,
      0,
      db
        .update(parties)
        .set({ tags: JSON.stringify(tags), updatedAt: now })
        .where(eq(parties.id, supplier.id)),
    );
  }

  await runBatch(db, statements);
  const entry = await readEntry(db, entryId);
  if (!entry) return apiError(c, "internal_server_error", 500);
  return c.json({ entry }, 201);
});

// ── Edit ───────────────────────────────────────────────────────────────────

rawMaterialRoute.put("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJson(c.req, updateSchema);
  if (!body) return apiError(c, "invalid_request", 400);

  const netKg = round3(body.netKg);
  const grossKg = body.grossKg === null ? null : round3(body.grossKg);
  if (grossKg !== null && grossKg < netKg) {
    return apiError(c, "invalid_request", 400, { field: "grossKg" });
  }

  const db = getDb(c.env.DB);
  const currentRows = await db
    .select({ batchId: rawEntries.batchId })
    .from(rawEntries)
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const current = currentRows[0];
  if (!current) return apiError(c, "not_found", 404);

  const supplierRows = await db
    .select({ id: parties.id, tags: parties.tags })
    .from(parties)
    .where(eq(parties.id, body.supplierId));
  const supplier = supplierRows[0];
  if (!supplier) {
    return apiError(c, "invalid_request", 400, { field: "supplierId" });
  }
  const owner = await resolveOwner(db, body.ownerId);
  if (!owner) {
    return apiError(c, "invalid_request", 400, { field: "ownerId" });
  }

  const now = toIso(new Date());
  const snapshot: RawSnapshot = {
    date: body.date,
    supplierId: body.supplierId,
    ownerId: body.ownerId,
    lotNo: body.lotNo,
    netKg,
    grossKg,
    denier: body.denier,
    challanNo: body.challanNo,
  };

  const statements: BatchItem<"sqlite">[] = [
    db
      .update(rawEntries)
      .set({
        date: body.date,
        supplierId: body.supplierId,
        grossKg,
        supplierChallanNo: body.challanNo,
        updatedAt: now,
      })
      .where(eq(rawEntries.id, id)),
    db
      .update(batches)
      .set({
        lotNo: body.lotNo,
        ownerId: body.ownerId,
        ownerType: owner.type,
        denier: body.denier,
        kg: netKg,
        updatedAt: now,
      })
      .where(eq(batches.id, current.batchId)),
    versionStatement(db, {
      entity: "raw_entry",
      recordId: id,
      kind: "edit",
      data: snapshot,
      userId: c.get("auth").userId,
    }),
  ];
  const supplierTags = parseTags(supplier.tags);
  const tags = withTag(supplierTags, "supplier");
  if (tags !== supplierTags) {
    statements.splice(
      2,
      0,
      db
        .update(parties)
        .set({ tags: JSON.stringify(tags), updatedAt: now })
        .where(eq(parties.id, supplier.id)),
    );
  }

  await runBatch(db, statements);
  const entry = await readEntry(db, id);
  if (!entry) return apiError(c, "internal_server_error", 500);
  return c.json({ entry });
});

// ── Delete — into the Recycle bin; the stock leaves with it ────────────────

rawMaterialRoute.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const rows = await db
    .select(joined)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .innerJoin(parties, eq(parties.id, rawEntries.supplierId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const row = rows[0];
  if (!row) return apiError(c, "not_found", 404);
  const now = toIso(new Date());
  await db.batch([
    db
      .update(rawEntries)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(rawEntries.id, id)),
    db
      .update(batches)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(batches.id, row.batchId)),
    versionStatement(db, {
      entity: "raw_entry",
      recordId: id,
      kind: "delete",
      data: toSnapshot(row),
      userId: c.get("auth").userId,
    }),
  ]);
  return c.body(null, 204);
});

// ── History — every version, newest first ──────────────────────────────────

rawMaterialRoute.get("/:id/history", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env.DB);
  const liveRows = await db
    .select({ id: rawEntries.id })
    .from(rawEntries)
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  if (!liveRows[0]) return apiError(c, "not_found", 404);

  const rows = await listVersions(db, "raw_entry", id);
  const companyRows = await db
    .select({ id: companies.id, name: companies.name })
    .from(companies);
  const partyRows = await db
    .select({ id: parties.id, name: parties.name })
    .from(parties);
  const payload: HistoryPayload = {
    versions: rows.map((row) => ({
      version: row.version,
      kind: row.kind as HistoryKind,
      byName: row.byName ?? "Unknown",
      at: row.at,
      data: JSON.parse(row.data) as RawSnapshot,
    })),
    companyNames: Object.fromEntries(
      companyRows.map((row) => [row.id, row.name]),
    ),
    partyNames: Object.fromEntries(partyRows.map((row) => [row.id, row.name])),
  };
  return c.json(payload);
});

// ── Restore one version — a restore is itself a new change ─────────────────

rawMaterialRoute.post("/:id/versions/:version/restore", async (c) => {
  const id = c.req.param("id");
  const version = Number(c.req.param("version"));
  if (!Number.isInteger(version) || version < 1) {
    return apiError(c, "invalid_request", 400);
  }

  const db = getDb(c.env.DB);
  const liveRows = await db
    .select({ batchId: rawEntries.batchId })
    .from(rawEntries)
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const live = liveRows[0];
  if (!live) return apiError(c, "not_found", 404);

  const versionRows = await db
    .select({ data: history.data })
    .from(history)
    .where(
      and(
        eq(history.entity, "raw_entry"),
        eq(history.recordId, id),
        eq(history.version, version),
      ),
    );
  const versionRow = versionRows[0];
  if (!versionRow) return apiError(c, "not_found", 404);

  const snap = JSON.parse(versionRow.data) as RawSnapshot;
  const supplierRows = await db
    .select({ id: parties.id })
    .from(parties)
    .where(eq(parties.id, snap.supplierId));
  if (!supplierRows[0]) return apiError(c, "invalid_request", 400);
  const owner = await resolveOwner(db, snap.ownerId);
  if (!owner) return apiError(c, "invalid_request", 400);

  const netKg = round3(snap.netKg);
  const grossKg = snap.grossKg === null ? null : round3(snap.grossKg);
  const data: RawSnapshot = { ...snap, netKg, grossKg };
  const now = toIso(new Date());
  await db.batch([
    db
      .update(rawEntries)
      .set({
        date: data.date,
        supplierId: data.supplierId,
        grossKg,
        supplierChallanNo: data.challanNo,
        updatedAt: now,
      })
      .where(eq(rawEntries.id, id)),
    db
      .update(batches)
      .set({
        lotNo: data.lotNo,
        ownerId: data.ownerId,
        ownerType: owner.type,
        denier: data.denier,
        kg: netKg,
        updatedAt: now,
      })
      .where(eq(batches.id, live.batchId)),
    versionStatement(db, {
      entity: "raw_entry",
      recordId: id,
      kind: "restore",
      data,
      userId: c.get("auth").userId,
    }),
  ]);
  const entry = await readEntry(db, id);
  if (!entry) return apiError(c, "internal_server_error", 500);
  return c.json({ entry });
});
