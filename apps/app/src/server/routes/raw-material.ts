import { Hono } from "hono";
import type { z } from "zod";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { coerce, object, string, uuid } from "zod";
import { alias } from "drizzle-orm/mysql-core";
import {
  RAW_CREATE_OPERATION_SCOPE,
  rawEntryCreateSchema,
  rawEntryInputSchema,
  rawEntrySaveResultSchema,
} from "@kataria-syntex/shared/raw-material";
import { isCanonicalUtcTimestamp } from "@kataria-syntex/shared/stock-operation-core";
import {
  RAW_STOCK_CHECK_OPERATION_SCOPE,
  RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
  rawRegisterCriteriaSchema,
  rawStockActionResultSchema,
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
} from "@kataria-syntex/shared";

import type {
  HistoryKind,
  HistoryPayload,
  RawEntry,
  RawSnapshot,
} from "@kataria-syntex/shared/business";

import {
  batches,
  companies,
  jobSends,
  operationBatchAllocations,
  parties,
  rawEntries,
} from "../db/schema";
import { requireAuth } from "../auth/session";
import {
  businessTransaction,
  requireWorkPermission,
} from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb, type Transaction } from "../lib/db";
import { toIso } from "../lib/datetime";
import {
  listVersions,
  appendVersion,
  retainedVersion,
  HistoryError,
} from "../lib/history";
import {
  checkRawStock,
  correctRawReceiptWeight,
  guardOrdinaryRawEdit,
  summarizeRawEntries,
  nextRawStockRevision,
  readRawStockEvidencePage,
} from "../modules/raw-stock-actions";
import { generateId } from "../lib/token";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { RawStockError } from "../modules/raw-stock-error";
import {
  listQualityStock,
  listReceiptRegister,
  receiptById,
} from "../modules/raw-material-register";
import { readRegisterCursor, registerScope } from "../lib/register-read";
import {
  entryOwner,
  joined,
  lockRawSnapshot,
  readEntry,
  resolveOwner,
  resolveOwnerConcurrently,
  toEntry,
} from "../modules/raw-material-data";
import { readJson } from "../lib/validate";
import {
  executeStockOperation,
  getStockOperation,
  isExpiredIntentResolutionWindow,
  OperationError,
  resolveRawStockOperationLookup,
} from "../lib/stock-operation";
import type { AuthEnv } from "./auth-shared";

const idSchema = string().trim().min(1).max(64);
const operationIdSchema = uuid();
const operationLookupQuerySchema = object({
  createdAt: string()
    .refine(isCanonicalUtcTimestamp, "Expected a canonical UTC ISO timestamp.")
    .optional(),
}).strict();
const listQuerySchema = object({ company: idSchema });
const checkQuerySchema = object({
  company: idSchema,
  supplier: idSchema,
  challan: string().trim().min(1).max(60),
  exclude: string().max(64).optional(),
});

/** A master reference that disappeared between load and save: same 400 shape
 *  the route used to return before opening the transaction. */
class RawSaveFieldError extends Error {
  constructor(public readonly field: "companyId" | "supplierId" | "ownerId") {
    super("invalid_raw_field");
    this.name = "RawSaveFieldError";
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function roundNullable3(value: number | null): number | null {
  return value === null ? null : round3(value);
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

  const supplierRows = input.supplierId
    ? await tx
        .select({ id: parties.id, name: parties.name })
        .from(parties)
        .where(and(eq(parties.id, input.supplierId), isNull(parties.deletedAt)))
    : [];
  const supplier = supplierRows[0];
  if (input.supplierId !== null && !supplier)
    throw new RawSaveFieldError("supplierId");

  const owner = await resolveOwner(tx, input.ownerId);
  if (!owner) throw new RawSaveFieldError("ownerId");

  const entryId = generateId();
  const batchId = generateId();
  const now = toIso(new Date());
  const snapshot: RawSnapshot = {
    entryKind: input.entryKind,
    date: input.date,
    supplierId: input.supplierId,
    ownerId: input.ownerId,
    lotNo: input.lotNo,
    netKg: input.netKg,
    grossKg: input.grossKg,
    tareKg: input.tareKg,
    bags: input.bags,
    eachBagKg: input.eachBagKg,
    cones: input.cones,
    boxes: input.boxes,
    notes: input.notes,
    denier: input.denier,
    doNo: input.doNo,
    challanNo: input.challanNo,
    invoiceNo: input.invoiceNo,
    creditNoteWithStock: input.creditNoteWithStock,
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
    weightSupplied: Number(input.netKg !== null),
    createdAt: now,
    updatedAt: now,
  });
  await tx.insert(rawEntries).values({
    id: entryId,
    batchId,
    entryKind: input.entryKind,
    date: input.date,
    supplierId: input.supplierId,
    grossKg: input.grossKg,
    tareKg: input.tareKg,
    bags: input.bags,
    eachBagKg: input.eachBagKg,
    cones: input.cones,
    boxes: input.boxes,
    notes: input.notes,
    doNo: input.doNo,
    supplierChallanNo: input.challanNo,
    invoiceNo: input.invoiceNo,
    creditNoteWithStock: Number(input.creditNoteWithStock),
    createdAt: now,
    updatedAt: now,
  });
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
      entryKind: input.entryKind,
      date: input.date,
      supplierId: input.supplierId,
      supplierName: supplier?.name ?? null,
      ownerId: input.ownerId,
      ownerType: owner.type,
      ownerName: owner.name,
      lotNo: input.lotNo,
      netKg: input.netKg,
      grossKg: input.grossKg,
      tareKg: input.tareKg,
      bags: input.bags,
      eachBagKg: input.eachBagKg,
      cones: input.cones,
      boxes: input.boxes,
      notes: input.notes,
      denier: input.denier,
      doNo: input.doNo,
      challanNo: input.challanNo,
      invoiceNo: input.invoiceNo,
      creditNoteWithStock: input.creditNoteWithStock,
      createdAt: now,
    },
  };
}

export const rawMaterialRoute = new Hono<AuthEnv>();
rawMaterialRoute.use("*", requireAuth);
rawMaterialRoute.use("*", requireWorkPermission("receipts.manage"));
rawMaterialRoute.onError((error, c) => {
  if (error instanceof HistoryError)
    return c.json({ error: error.code }, error.status);
  if (error instanceof RawStockError)
    return apiError(c, error.code, error.status);
  if (error instanceof OperationError) {
    if (error.code === "operation_invalid")
      return apiError(c, "invalid_request", 400);
    if (error.code === "operation_conflict")
      return apiError(c, "operation_conflict", 409);
    if (error.code === "operation_expired")
      return apiError(c, "operation_expired", 409);
    return apiError(c, "internal_server_error", 500);
  }
  throw error;
});

// ── The register — the active company's entries, newest first ──────────────

rawMaterialRoute.get("/", async (c) => {
  const parsed = listQuerySchema.safeParse({ company: c.req.query("company") });
  if (!parsed.success) return apiError(c, "invalid_request", 400);
  const db = getDb(c.env);

  const ownerCompany = alias(companies, "owner_company");
  const ownerParty = alias(parties, "owner_party");
  const rows = await db
    .select({
      ...joined,
      ownerCompanyId: ownerCompany.id,
      ownerCompanyName: ownerCompany.name,
      ownerPartyId: ownerParty.id,
      ownerPartyName: ownerParty.name,
    })
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .leftJoin(ownerCompany, eq(ownerCompany.id, batches.ownerId))
    .leftJoin(ownerParty, eq(ownerParty.id, batches.ownerId))
    .where(
      and(
        isNull(rawEntries.deletedAt),
        eq(batches.companyId, parsed.data.company),
      ),
    )
    .orderBy(desc(rawEntries.date), desc(rawEntries.createdAt));

  const entries = rows.flatMap((row) => {
    const owner = entryOwner(row);
    return owner ? [toEntry(row, owner)] : [];
  });
  // Each summary call stays within one evidence-query chunk; this route uses
  // the top-level database, so the independent reads can run concurrently.
  const chunks = [];
  for (let start = 0; start < rows.length; start += 200)
    chunks.push(rows.slice(start, start + 200));
  const summaries = await Promise.all(
    chunks.map((chunk) => summarizeRawEntries(db, chunk)),
  );
  return c.json({ entries, stock: Object.assign({}, ...summaries) });
});

// ── Duplicate challan check — checked live while the form is open ──────────

rawMaterialRoute.get("/register", async (c) => {
  const query = rawRegisterCriteriaSchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request", 400);
  const scope = await registerScope(c.get("auth"), "raw-material", query.data);
  const cursor = readRegisterCursor(c.req.query("cursor"), scope);
  if (cursor === null) return apiError(c, "invalid_request", 400);
  return c.json(
    await listReceiptRegister(getDb(c.env), query.data, scope, cursor),
  );
});

rawMaterialRoute.get("/quality-stock", async (c) => {
  const parsed = listQuerySchema.safeParse({ company: c.req.query("company") });
  if (!parsed.success) return apiError(c, "invalid_request", 400);
  c.header("Cache-Control", "no-store");
  return c.json(await listQualityStock(getDb(c.env), parsed.data.company));
});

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
  const operation = readStockOperationReference(c.req.raw.headers, {
    required: false,
  });
  const body = await readJson(c.req, rawEntryCreateSchema);
  if (!body) return apiError(c, "invalid_request", 400);

  const netKg = roundNullable3(body.netKg);
  const grossKg = roundNullable3(body.grossKg);
  const tareKg = roundNullable3(body.tareKg);
  const eachBagKg = roundNullable3(body.eachBagKg);
  if (grossKg !== null && netKg !== null && grossKg < netKg) {
    return apiError(c, "invalid_request", 400, { field: "grossKg" });
  }
  // Normalised, validated create payload: the hash covers every field the
  // save writes, including the company register it writes into.
  const input = { ...body, netKg, grossKg, tareKg, eachBagKg };

  const db = getDb(c.env);
  const auth = c.get("auth");
  try {
    const saved = await businessTransaction(
      db,
      auth,
      "receipts.manage",
      async (tx) =>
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
  const query = operationLookupQuerySchema.safeParse(c.req.query());
  if (
    !operationIdSchema.safeParse(id).success ||
    id !== id.toLowerCase() ||
    !query.success
  ) {
    return apiError(c, "invalid_request", 400);
  }
  const db = getDb(c.env);
  const auth = c.get("auth");
  const requestedCreatedAt = query.data.createdAt;
  const found =
    requestedCreatedAt && isExpiredIntentResolutionWindow(requestedCreatedAt)
      ? await businessTransaction(db, auth, "receipts.manage", (tx) =>
          resolveRawStockOperationLookup(
            tx,
            auth.userId,
            id,
            requestedCreatedAt,
          ),
        )
      : await getStockOperation(db, auth.userId, id);
  if (found.status === "not_saved") {
    return c.json({
      status: "not_saved",
      scope: RAW_CREATE_OPERATION_SCOPE,
      id,
      createdAt: found.createdAt,
    });
  }
  if (
    found.status === "unknown" ||
    ![
      RAW_CREATE_OPERATION_SCOPE,
      RAW_STOCK_CHECK_OPERATION_SCOPE,
      RAW_WEIGHT_CORRECTION_OPERATION_SCOPE,
    ].includes(found.scope)
  ) {
    return c.json({ status: "unknown" });
  }
  const parsed =
    found.scope === RAW_CREATE_OPERATION_SCOPE
      ? rawEntrySaveResultSchema.safeParse(found.result)
      : rawStockActionResultSchema.safeParse(found.result);
  if (!parsed.success) throw new OperationError("operation_corrupt", 500);
  return c.json({
    status: "committed",
    scope: found.scope,
    createdAt: found.createdAt,
    result: parsed.data,
  });
});

rawMaterialRoute.get("/:id", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const query = listQuerySchema.safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request", 400);
  const row = await receiptById(getDb(c.env), query.data.company, id.data);
  if (!row) return apiError(c, "not_found", 404);
  return c.json(row);
});

rawMaterialRoute.get("/:id/stock", async (c) => {
  const id = idSchema.safeParse(c.req.param("id"));
  const query = object({
    beforeRevision: coerce
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
  }).safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request", 400);
  c.header("Cache-Control", "no-store");
  return c.json(
    await readRawStockEvidencePage(
      getDb(c.env),
      id.data,
      query.data.beforeRevision,
    ),
  );
});

rawMaterialRoute.post("/:id/physical-check", async (c) => {
  const operation = readStockOperationReference(c.req.raw.headers);
  const id = idSchema.safeParse(c.req.param("id"));
  const input = await readJson(c.req, rawStockPhysicalCheckInputSchema);
  if (!id.success || !input) return apiError(c, "invalid_request", 400);
  c.header("Cache-Control", "no-store");
  return c.json(
    await checkRawStock(getDb(c.env), c.get("auth"), id.data, input, operation),
  );
});

rawMaterialRoute.post("/:id/weight-correction", async (c) => {
  const operation = readStockOperationReference(c.req.raw.headers);
  const id = idSchema.safeParse(c.req.param("id"));
  const input = await readJson(c.req, rawStockWeightCorrectionInputSchema);
  if (!id.success || !input) return apiError(c, "invalid_request", 400);
  c.header("Cache-Control", "no-store");
  return c.json(
    await correctRawReceiptWeight(
      getDb(c.env),
      c.get("auth"),
      id.data,
      input,
      operation,
    ),
  );
});

// ── Edit ───────────────────────────────────────────────────────────────────

rawMaterialRoute.put("/:id", async (c) => {
  const idParsed = idSchema.safeParse(c.req.param("id"));
  const body = await readJson(c.req, rawEntryInputSchema);
  if (!idParsed.success || !body) return apiError(c, "invalid_request", 400);
  const id = idParsed.data;

  const netKg = roundNullable3(body.netKg);
  const grossKg = roundNullable3(body.grossKg);
  const tareKg = roundNullable3(body.tareKg);
  const eachBagKg = roundNullable3(body.eachBagKg);
  if (grossKg !== null && netKg !== null && grossKg < netKg) {
    return apiError(c, "invalid_request", 400, { field: "grossKg" });
  }

  const db = getDb(c.env);
  // Record scope, supplier and owner are independent reads.
  const [currentRows, supplierRows, owner] = await Promise.all([
    db
      .select({ batchId: rawEntries.batchId })
      .from(rawEntries)
      .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt))),
    body.supplierId
      ? db
          .select({ id: parties.id })
          .from(parties)
          .where(
            and(eq(parties.id, body.supplierId), isNull(parties.deletedAt)),
          )
      : [],
    resolveOwnerConcurrently(db, body.ownerId),
  ]);
  const current = currentRows[0];
  if (!current) return apiError(c, "not_found", 404);

  const supplier = supplierRows[0];
  if (body.supplierId !== null && !supplier) {
    return apiError(c, "invalid_request", 400, { field: "supplierId" });
  }
  if (!owner) {
    return apiError(c, "invalid_request", 400, { field: "ownerId" });
  }

  const now = toIso(new Date());
  const snapshot: RawSnapshot = {
    entryKind: body.entryKind,
    date: body.date,
    supplierId: body.supplierId,
    ownerId: body.ownerId,
    lotNo: body.lotNo,
    netKg,
    grossKg,
    tareKg,
    bags: body.bags,
    eachBagKg,
    cones: body.cones,
    boxes: body.boxes,
    notes: body.notes,
    denier: body.denier,
    doNo: body.doNo,
    challanNo: body.challanNo,
    invoiceNo: body.invoiceNo,
    creditNoteWithStock: body.creditNoteWithStock,
  };

  await businessTransaction(
    db,
    c.get("auth"),
    "receipts.manage",
    async (tx) => {
      const previous = await lockRawSnapshot(tx, id);
      await guardOrdinaryRawEdit(tx, previous, snapshot);
      await tx
        .update(rawEntries)
        .set({
          entryKind: body.entryKind,
          date: body.date,
          supplierId: body.supplierId,
          grossKg,
          tareKg,
          bags: body.bags,
          eachBagKg,
          cones: body.cones,
          boxes: body.boxes,
          notes: body.notes,
          doNo: body.doNo,
          supplierChallanNo: body.challanNo,
          invoiceNo: body.invoiceNo,
          creditNoteWithStock: Number(body.creditNoteWithStock),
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
          weightSupplied: Number(netKg !== null),
          stockRevision: nextRawStockRevision(previous.stock.stockRevision),
          updatedAt: now,
        })
        .where(eq(batches.id, current.batchId));
      await appendVersion(tx, {
        entity: "raw_entry",
        recordId: id,
        kind: "edit",
        before: previous.snapshot,
        data: snapshot,
        userId: c.get("auth").userId,
      });
    },
  );
  const entry = await readEntry(db, id);
  if (!entry) return apiError(c, "internal_server_error", 500);
  return c.json({ entry });
});

// ── Delete — into the Recycle bin; the stock leaves with it ────────────────

rawMaterialRoute.delete("/:id", async (c) => {
  const idParsed = idSchema.safeParse(c.req.param("id"));
  if (!idParsed.success) return apiError(c, "invalid_request", 400);
  const id = idParsed.data;
  const db = getDb(c.env);
  const rows = await db
    .select(joined)
    .from(rawEntries)
    .innerJoin(batches, eq(batches.id, rawEntries.batchId))
    .leftJoin(parties, eq(parties.id, rawEntries.supplierId))
    .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt)));
  const row = rows[0];
  if (!row) return apiError(c, "not_found", 404);
  const now = toIso(new Date());
  await businessTransaction(
    db,
    c.get("auth"),
    "receipts.manage",
    async (tx) => {
      const previous = await lockRawSnapshot(tx, id);
      const [movement] = await tx
        .select({ id: operationBatchAllocations.recordId })
        .from(operationBatchAllocations)
        .where(eq(operationBatchAllocations.batchId, previous.batchId))
        .limit(1);
      // Job-work sends raise the source's allocated weight without writing an
      // allocation row, so the send itself must also keep the receipt here.
      const sent =
        previous.stock.allocatedKg > 0
          ? true
          : (
              await tx
                .select({ id: jobSends.id })
                .from(jobSends)
                .where(eq(jobSends.sourceBatchId, previous.batchId))
                .limit(1)
            ).length > 0;
      if (movement || sent) throw new RawStockError("stock_already_moved");
      await tx
        .update(rawEntries)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(rawEntries.id, id));
      await tx
        .update(batches)
        .set({
          deletedAt: now,
          updatedAt: now,
          stockRevision: nextRawStockRevision(previous.stock.stockRevision),
        })
        .where(eq(batches.id, row.batchId));
      await appendVersion(tx, {
        entity: "raw_entry",
        recordId: id,
        kind: "delete",
        data: previous.snapshot,
        before: previous.snapshot,
        userId: c.get("auth").userId,
      });
    },
  );
  return c.body(null, 204);
});

// ── History — every version, newest first ──────────────────────────────────

rawMaterialRoute.get("/:id/history", async (c) => {
  const idParsed = idSchema.safeParse(c.req.param("id"));
  if (!idParsed.success) return apiError(c, "invalid_request", 400);
  const id = idParsed.data;
  const db = getDb(c.env);
  const [liveRows, rows] = await Promise.all([
    db
      .select({ id: rawEntries.id })
      .from(rawEntries)
      .where(and(eq(rawEntries.id, id), isNull(rawEntries.deletedAt))),
    listVersions(db, "raw_entry", id),
  ]);
  if (!liveRows[0]) return apiError(c, "not_found", 404);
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
    ...new Set(
      snapshots.flatMap((row) =>
        row.supplierId === null ? [row.ownerId] : [row.supplierId, row.ownerId],
      ),
    ),
  ];
  const [companyRows, partyRows] = await Promise.all([
    ownerIds.length
      ? db
          .select({ id: companies.id, name: companies.name })
          .from(companies)
          .where(inArray(companies.id, ownerIds))
      : [],
    partyIds.length
      ? db
          .select({ id: parties.id, name: parties.name })
          .from(parties)
          .where(inArray(parties.id, partyIds))
      : [],
  ]);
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
  const idParsed = idSchema.safeParse(c.req.param("id"));
  const version = Number(c.req.param("version"));
  if (
    !idParsed.success ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    version > 2_147_483_647
  ) {
    return apiError(c, "invalid_request", 400);
  }
  const id = idParsed.data;
  const db = getDb(c.env);
  await businessTransaction(
    db,
    c.get("auth"),
    ["receipts.manage", "history.restore"],
    async (tx) => {
      const current = await lockRawSnapshot(tx, id);
      const stored = await retainedVersion(tx, "raw_entry", id, version);
      if (!stored) throw new HistoryError("not_found", 404);
      const parsed = rawEntryInputSchema.safeParse(
        JSON.parse(stored.data) as unknown,
      );
      if (!parsed.success) throw new HistoryError("not_found", 404);
      const snapshot = parsed.data;
      const [supplier] = snapshot.supplierId
        ? await tx
            .select({ id: parties.id })
            .from(parties)
            .where(
              and(
                eq(parties.id, snapshot.supplierId),
                isNull(parties.deletedAt),
              ),
            )
            .limit(1)
        : [undefined];
      const owner = await resolveOwner(tx, snapshot.ownerId);
      if ((snapshot.supplierId !== null && !supplier) || !owner)
        throw new HistoryError("not_found", 404);
      const netKg = roundNullable3(snapshot.netKg);
      const grossKg = roundNullable3(snapshot.grossKg);
      const tareKg = roundNullable3(snapshot.tareKg);
      const eachBagKg = roundNullable3(snapshot.eachBagKg);
      const data: RawSnapshot = {
        ...snapshot,
        netKg,
        grossKg,
        tareKg,
        eachBagKg,
      };
      const now = toIso(new Date());
      await guardOrdinaryRawEdit(tx, current, data);
      await tx
        .update(rawEntries)
        .set({
          entryKind: data.entryKind,
          date: data.date,
          supplierId: data.supplierId,
          grossKg,
          tareKg,
          bags: data.bags,
          eachBagKg,
          cones: data.cones,
          boxes: data.boxes,
          notes: data.notes,
          doNo: data.doNo,
          supplierChallanNo: data.challanNo,
          invoiceNo: data.invoiceNo,
          creditNoteWithStock: Number(data.creditNoteWithStock),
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
          weightSupplied: Number(netKg !== null),
          stockRevision: nextRawStockRevision(current.stock.stockRevision),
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
    },
  );
  const entry = await readEntry(db, id);
  if (!entry) return apiError(c, "internal_server_error", 500);
  return c.json({ entry });
});
