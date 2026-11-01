import { Hono } from "hono";
import type { Context } from "hono";
import { and, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  RAW_CREATE_OPERATION_SCOPE,
  rawEntryCreateSchema,
  rawEntryInputSchema,
  rawEntrySaveResultSchema,
} from "@kataria-syntex/shared";

import type {
  HistoryKind,
  HistoryPayload,
  OwnerType,
  RawEntry,
  RawSnapshot,
} from "@kataria-syntex/shared";

import { batches, companies, parties, rawEntries } from "../db/schema";
import { requireAuth } from "../auth/session";
import { businessTransaction, requireBusinessAdmin } from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb, type Db, type Transaction } from "../lib/db";
import { toIso } from "../lib/datetime";
import {
  listVersions,
  appendVersion,
  retainedVersion,
  HistoryError,
} from "../lib/history";
import { tagPartyByUse } from "../modules/masters";
import { guardRawAllocation, JobWorkError } from "../modules/job-work";
import { generateId } from "../lib/token";
import { readJson } from "../lib/validate";
import {
  executeStockOperation,
  getStockOperation,
  OperationError,
} from "../lib/stock-operation";
import type { AuthEnv } from "./auth-shared";

const idSchema = z.string().trim().min(1).max(64);
const operationIdSchema = z.uuid();
const listQuerySchema = z.object({ company: idSchema });
const checkQuerySchema = z.object({
  company: idSchema,
  supplier: idSchema,
  challan: z.string().trim().min(1).max(60),
  exclude: z.string().max(64).optional(),
});

function canonicalTimestamp(value: string): boolean {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

/** Both headers absent keeps the plain create path; anything partial or
 *  malformed is rejected before any business SQL runs. */
function readOperation(
  c: Context<AuthEnv>,
): { id: string; createdAt: string } | null {
  const id = c.req.header("x-operation-id");
  const createdAt = c.req.header("x-operation-created-at");
  if (id === undefined && createdAt === undefined) return null;
  if (
    id === undefined ||
    createdAt === undefined ||
    !operationIdSchema.safeParse(id).success ||
    id !== id.toLowerCase() ||
    !canonicalTimestamp(createdAt)
  )
    throw new OperationError("operation_invalid");
  return { id, createdAt };
}

/** A master reference that disappeared between load and save: same 400 shape
 *  the route used to return before opening the transaction. */
class RawSaveFieldError extends Error {
  constructor(public readonly field: "companyId" | "supplierId" | "ownerId") {
    super("invalid_raw_field");
    this.name = "RawSaveFieldError";
  }
}

async function lockRawSnapshot(tx: Transaction, id: string) {
  const [row] = await tx
    .select({
      batchId: rawEntries.batchId,
      date: rawEntries.date,
      supplierId: rawEntries.supplierId,
      ownerId: batches.ownerId,
      lotNo: batches.lotNo,
      netKg: batches.kg,
      grossKg: rawEntries.grossKg,
      denier: batches.denier,
      challanNo: rawEntries.supplierChallanNo,
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)))
    .limit(1)
    .for("update");
  if (!row) throw new HistoryError("not_found", 404);
  const snapshot: RawSnapshot = {
    date: row.date,
    supplierId: row.supplierId,
    ownerId: row.ownerId,
    lotNo: row.lotNo,
    netKg: row.netKg,
    grossKg: row.grossKg,
    denier: row.denier,
    challanNo: row.challanNo,
  };
  return { batchId: row.batchId, snapshot };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Validates master references and writes stock, history and the mirrored
 *  response inside the caller's locked business transaction. */
async function saveRawEntry(
  tx: Transaction,
  input: z.infer<typeof rawEntryCreateSchema>,
  userId: string,
): Promise<{ entry: RawEntry }> {
  const companyRows = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.id, input.companyId), isNull(companies.deletedAt)));
  if (!companyRows[0]) throw new RawSaveFieldError("companyId");

  const supplierRows = await tx
    .select({ id: parties.id, name: parties.name, tags: parties.tags })
    .from(parties)
    .where(eq(parties.id, input.supplierId));
  const supplier = supplierRows[0];
  if (!supplier) throw new RawSaveFieldError("supplierId");

  const owner = await resolveOwner(tx, input.ownerId);
  if (!owner) throw new RawSaveFieldError("ownerId");

  const entryId = generateId();
  const batchId = generateId();
  const now = toIso(new Date());
  const snapshot: RawSnapshot = {
    date: input.date,
    supplierId: input.supplierId,
    ownerId: input.ownerId,
    lotNo: input.lotNo,
    netKg: input.netKg,
    grossKg: input.grossKg,
    denier: input.denier,
    challanNo: input.challanNo,
  };

  await tx.insert(batches).values({
    id: batchId,
    lotNo: input.lotNo,
    companyId: input.companyId,
    ownerId: input.ownerId,
    ownerType: owner.type,
    holderId: input.companyId,
    holderType: "factory",
    stage: "raw",
    denier: input.denier,
    kg: input.netKg,
    createdAt: now,
    updatedAt: now,
  });
  await tx.insert(rawEntries).values({
    id: entryId,
    batchId,
    date: input.date,
    supplierId: input.supplierId,
    grossKg: input.grossKg,
    supplierChallanNo: input.challanNo,
    createdAt: now,
    updatedAt: now,
  });
  await tagPartyByUse(tx, supplier.id, "supplier", userId);
  await appendVersion(tx, {
    entity: "raw_entry",
    recordId: entryId,
    kind: "create",
    before: null,
    data: snapshot,
    userId,
  });

  return {
    entry: {
      id: entryId,
      date: input.date,
      supplierId: input.supplierId,
      supplierName: supplier.name,
      ownerId: input.ownerId,
      ownerType: owner.type,
      ownerName: owner.name,
      lotNo: input.lotNo,
      netKg: input.netKg,
      grossKg: input.grossKg,
      denier: input.denier,
      challanNo: input.challanNo,
      createdAt: now,
    },
  };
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
rawMaterialRoute.onError((error, c) => {
  if (error instanceof HistoryError)
    return c.json({ error: error.code }, error.status);
  throw error;
});
rawMaterialRoute.use("*", requireAuth);
rawMaterialRoute.use("*", requireBusinessAdmin);
rawMaterialRoute.onError((error, c) => {
  if (error instanceof OperationError) {
    if (error.code === "operation_invalid")
      return apiError(c, "invalid_request", 400);
    if (error.code === "operation_conflict")
      return apiError(c, "operation_conflict", 409);
    if (error.code === "operation_expired")
      return apiError(c, "operation_expired", 409);
    return apiError(c, "internal_server_error", 500);
  }
  if (error instanceof JobWorkError) return apiError(c, error.code, 409);
  throw error;
});

// ── The register — the active company's entries, newest first ──────────────

rawMaterialRoute.get("/", async (c) => {
  const parsed = listQuerySchema.safeParse({ company: c.req.query("company") });
  if (!parsed.success) return apiError(c, "invalid_request", 400);
  const db = getDb(c.env);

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
  const db = getDb(c.env);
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
  const operation = readOperation(c);
  const body = await readJson(c.req, rawEntryCreateSchema);
  if (!body) return apiError(c, "invalid_request", 400);

  const netKg = round3(body.netKg);
  const grossKg = body.grossKg === null ? null : round3(body.grossKg);
  if (grossKg !== null && grossKg < netKg) {
    return apiError(c, "invalid_request", 400, { field: "grossKg" });
  }
  // Normalised, validated create payload: the hash covers every field the
  // save writes, including the company register it writes into.
  const input = { ...body, netKg, grossKg };

  const db = getDb(c.env);
  const auth = c.get("auth");
  try {
    const saved = await businessTransaction(db, auth, async (tx) =>
      operation
        ? executeStockOperation(
            tx,
            {
              userId: auth.userId,
              id: operation.id,
              createdAt: operation.createdAt,
              scope: RAW_CREATE_OPERATION_SCOPE,
              payload: input,
            },
            rawEntrySaveResultSchema,
            () => saveRawEntry(tx, input, auth.userId),
          )
        : saveRawEntry(tx, input, auth.userId),
    );
    return c.json(saved, 201);
  } catch (error) {
    if (error instanceof RawSaveFieldError) {
      return apiError(c, "invalid_request", 400, { field: error.field });
    }
    throw error;
  }
});

// ── Operation receipt lookup — only the caller's own create receipts ───────
// Registered before the dynamic ":id" routes so the literal segment wins.

rawMaterialRoute.get("/operations/:id", async (c) => {
  const id = c.req.param("id");
  if (!operationIdSchema.safeParse(id).success || id !== id.toLowerCase()) {
    return apiError(c, "invalid_request", 400);
  }
  const found = await getStockOperation(getDb(c.env), c.get("auth").userId, id);
  if (
    found.status === "unknown" ||
    found.scope !== RAW_CREATE_OPERATION_SCOPE
  ) {
    return c.json({ status: "unknown" });
  }
  const parsed = rawEntrySaveResultSchema.safeParse(found.result);
  if (!parsed.success) throw new OperationError("operation_corrupt", 500);
  return c.json({
    status: "committed",
    scope: found.scope,
    createdAt: found.createdAt,
    result: parsed.data,
  });
});

// ── Edit ───────────────────────────────────────────────────────────────────

rawMaterialRoute.put("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJson(c.req, rawEntryInputSchema);
  if (!body) return apiError(c, "invalid_request", 400);

  const netKg = round3(body.netKg);
  const grossKg = body.grossKg === null ? null : round3(body.grossKg);
  if (grossKg !== null && grossKg < netKg) {
    return apiError(c, "invalid_request", 400, { field: "grossKg" });
  }

  const db = getDb(c.env);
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

  await businessTransaction(db, c.get("auth"), async (tx) => {
    const previous = await lockRawSnapshot(tx, id);
    await guardRawAllocation(tx, previous.batchId, snapshot);
    await tx
      .update(rawEntries)
      .set({
        date: body.date,
        supplierId: body.supplierId,
        grossKg,
        supplierChallanNo: body.challanNo,
        updatedAt: now,
      })
      .where(eq(rawEntries.id, id));
    await tx
      .update(batches)
      .set({
        lotNo: body.lotNo,
        ownerId: body.ownerId,
        ownerType: owner.type,
        denier: body.denier,
        kg: netKg,
        updatedAt: now,
      })
      .where(eq(batches.id, current.batchId));
    await tagPartyByUse(tx, supplier.id, "supplier", c.get("auth").userId);
    await appendVersion(tx, {
      entity: "raw_entry",
      recordId: id,
      kind: "edit",
      before: previous.snapshot,
      data: snapshot,
      userId: c.get("auth").userId,
    });
  });
  const entry = await readEntry(db, id);
  if (!entry) return apiError(c, "internal_server_error", 500);
  return c.json({ entry });
});

// ── Delete — into the Recycle bin; the stock leaves with it ────────────────

rawMaterialRoute.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env);
  const rows = await db
    .select(joined)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .innerJoin(parties, eq(parties.id, rawEntries.supplierId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const row = rows[0];
  if (!row) return apiError(c, "not_found", 404);
  const now = toIso(new Date());
  await businessTransaction(db, c.get("auth"), async (tx) => {
    const previous = await lockRawSnapshot(tx, id);
    await tx
      .update(rawEntries)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(rawEntries.id, id));
    await tx
      .update(batches)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(batches.id, row.batchId));
    await appendVersion(tx, {
      entity: "raw_entry",
      recordId: id,
      kind: "delete",
      data: previous.snapshot,
      before: previous.snapshot,
      userId: c.get("auth").userId,
    });
  });
  return c.body(null, 204);
});

// ── History — every version, newest first ──────────────────────────────────

rawMaterialRoute.get("/:id/history", async (c) => {
  const id = c.req.param("id");
  const db = getDb(c.env);
  const liveRows = await db
    .select({ id: rawEntries.id })
    .from(rawEntries)
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  if (!liveRows[0]) return apiError(c, "not_found", 404);

  const rows = await listVersions(db, "raw_entry", id);
  const versions = rows.map((row) => ({
    version: row.version,
    kind: row.kind as HistoryKind,
    byName: row.byName ?? "Unknown",
    at: row.at,
    data: rawEntryInputSchema.parse(JSON.parse(row.data)),
    before:
      row.beforeData === null
        ? undefined
        : row.beforeData === "null"
          ? null
          : rawEntryInputSchema.parse(JSON.parse(row.beforeData)),
  }));
  const snapshots = versions.flatMap((row) =>
    row.before ? [row.data, row.before] : [row.data],
  );
  const ownerIds = [...new Set(snapshots.map((row) => row.ownerId))];
  const partyIds = [
    ...new Set(snapshots.flatMap((row) => [row.supplierId, row.ownerId])),
  ];
  const companyRows = ownerIds.length
    ? await db
        .select({ id: companies.id, name: companies.name })
        .from(companies)
        .where(inArray(companies.id, ownerIds))
    : [];
  const partyRows = partyIds.length
    ? await db
        .select({ id: parties.id, name: parties.name })
        .from(parties)
        .where(inArray(parties.id, partyIds))
    : [];
  const payload: HistoryPayload = {
    versions,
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
  if (
    !Number.isSafeInteger(version) ||
    version < 1 ||
    version > 2_147_483_647
  ) {
    return apiError(c, "invalid_request", 400);
  }
  const db = getDb(c.env);
  await businessTransaction(db, c.get("auth"), async (tx) => {
    const current = await lockRawSnapshot(tx, id);
    const stored = await retainedVersion(tx, "raw_entry", id, version);
    if (!stored) throw new HistoryError("not_found", 404);
    const parsed = rawEntryInputSchema.safeParse(
      JSON.parse(stored.data) as unknown,
    );
    if (!parsed.success) throw new HistoryError("not_found", 404);
    const snapshot = parsed.data;
    const [supplier] = await tx
      .select({ id: parties.id })
      .from(parties)
      .where(
        and(eq(parties.id, snapshot.supplierId), isNull(parties.deletedAt)),
      )
      .limit(1);
    const owner = await resolveOwner(tx, snapshot.ownerId);
    if (!supplier || !owner) throw new HistoryError("not_found", 404);
    const netKg = round3(snapshot.netKg);
    const grossKg = snapshot.grossKg === null ? null : round3(snapshot.grossKg);
    const data: RawSnapshot = { ...snapshot, netKg, grossKg };
    const now = toIso(new Date());
    await guardRawAllocation(tx, current.batchId, data);
    await tx
      .update(rawEntries)
      .set({
        date: data.date,
        supplierId: data.supplierId,
        grossKg,
        supplierChallanNo: data.challanNo,
        updatedAt: now,
      })
      .where(eq(rawEntries.id, id));
    await tx
      .update(batches)
      .set({
        lotNo: data.lotNo,
        ownerId: data.ownerId,
        ownerType: owner.type,
        denier: data.denier,
        kg: netKg,
        updatedAt: now,
      })
      .where(eq(batches.id, current.batchId));
    await appendVersion(tx, {
      entity: "raw_entry",
      recordId: id,
      kind: "restore",
      before: current.snapshot,
      data,
      userId: c.get("auth").userId,
    });
  });
  const entry = await readEntry(db, id);
  if (!entry) return apiError(c, "internal_server_error", 500);
  return c.json({ entry });
});
