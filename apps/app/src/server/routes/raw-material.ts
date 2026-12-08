import { Hono } from "hono";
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
} from "@kataria-syntex/shared/raw-stock-operation-core";
import { rawRegisterCriteriaSchema } from "@kataria-syntex/shared/register-page";
import { rawStockActionResultSchema } from "@kataria-syntex/shared/raw-stock-operation";
import {
  rawStockPhysicalCheckInputSchema,
  rawStockWeightCorrectionInputSchema,
} from "@kataria-syntex/shared/raw-stock";

import type {
  HistoryKind,
  HistoryPayload,
} from "@kataria-syntex/shared/business";

import { batches, companies, parties, rawEntries } from "../db/schema";
import { requireAuth } from "../auth/session";
import {
  businessTransaction,
  requireWorkPermission,
} from "../auth/permissions";
import { apiError } from "../lib/api-error";
import { getDb } from "../lib/db";
import { listVersions, HistoryError } from "../lib/history";
import {
  checkRawStock,
  correctRawReceiptWeight,
  summarizeRawEntries,
  readRawStockEvidencePage,
} from "../modules/raw-stock-actions";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { RawStockError } from "../modules/raw-stock-error";
import {
  listQualityStock,
  listReceiptRegister,
  receiptById,
} from "../modules/raw-material-register";
import { readRegisterCursor, registerScope } from "../lib/register-read";
import { entryOwner, joined, toEntry } from "../modules/raw-material-data";
import {
  createRawEntry,
  deleteRawEntry,
  editRawEntry,
  RawSaveFieldError,
  rawSaveWeights,
  restoreRawEntryVersion,
} from "../modules/raw-material-save";
import { readJson } from "../lib/validate";
import {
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
/** Optional company scope on by-id routes: enforced when sent, ignored when omitted. */
const companyScopeQuerySchema = object({ company: idSchema.optional() });
const checkQuerySchema = object({
  company: idSchema,
  supplier: idSchema,
  challan: string().trim().min(1).max(60),
  exclude: string().max(64).optional(),
});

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

  // Normalised, validated create payload: the hash covers every field the
  // save writes, including the company register it writes into.
  const input = { ...body, ...rawSaveWeights(body) };
  if (
    input.grossKg !== null &&
    input.netKg !== null &&
    input.grossKg < input.netKg
  ) {
    return apiError(c, "invalid_request", 400, { field: "grossKg" });
  }

  try {
    const saved = await createRawEntry(
      getDb(c.env),
      c.get("auth"),
      input,
      operation,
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
    company: idSchema.optional(),
  }).safeParse(c.req.query());
  if (!id.success || !query.success) return apiError(c, "invalid_request", 400);
  c.header("Cache-Control", "no-store");
  return c.json(
    await readRawStockEvidencePage(
      getDb(c.env),
      id.data,
      query.data.beforeRevision,
      query.data.company,
    ),
  );
});

rawMaterialRoute.post("/:id/physical-check", async (c) => {
  const operation = readStockOperationReference(c.req.raw.headers);
  const id = idSchema.safeParse(c.req.param("id"));
  const scope = companyScopeQuerySchema.safeParse(c.req.query());
  const input = await readJson(c.req, rawStockPhysicalCheckInputSchema);
  if (!id.success || !scope.success || !input)
    return apiError(c, "invalid_request", 400);
  c.header("Cache-Control", "no-store");
  return c.json(
    await checkRawStock(
      getDb(c.env),
      c.get("auth"),
      id.data,
      input,
      operation,
      scope.data.company,
    ),
  );
});

rawMaterialRoute.post("/:id/weight-correction", async (c) => {
  const operation = readStockOperationReference(c.req.raw.headers);
  const id = idSchema.safeParse(c.req.param("id"));
  const scope = companyScopeQuerySchema.safeParse(c.req.query());
  const input = await readJson(c.req, rawStockWeightCorrectionInputSchema);
  if (!id.success || !scope.success || !input)
    return apiError(c, "invalid_request", 400);
  c.header("Cache-Control", "no-store");
  return c.json(
    await correctRawReceiptWeight(
      getDb(c.env),
      c.get("auth"),
      id.data,
      input,
      operation,
      scope.data.company,
    ),
  );
});

// ── Edit ───────────────────────────────────────────────────────────────────

rawMaterialRoute.put("/:id", async (c) => {
  const idParsed = idSchema.safeParse(c.req.param("id"));
  const scope = companyScopeQuerySchema.safeParse(c.req.query());
  const body = await readJson(c.req, rawEntryInputSchema);
  if (!idParsed.success || !scope.success || !body)
    return apiError(c, "invalid_request", 400);
  const weights = rawSaveWeights(body);
  if (
    weights.grossKg !== null &&
    weights.netKg !== null &&
    weights.grossKg < weights.netKg
  ) {
    return apiError(c, "invalid_request", 400, { field: "grossKg" });
  }

  try {
    const result = await editRawEntry(
      getDb(c.env),
      c.get("auth"),
      idParsed.data,
      body,
      scope.data.company,
    );
    if (result.status === "unreadable")
      return apiError(c, "internal_server_error", 500);
    return c.json({ entry: result.entry });
  } catch (error) {
    if (error instanceof RawSaveFieldError) {
      return apiError(c, "invalid_request", 400, { field: error.field });
    }
    throw error;
  }
});

// ── Delete — into the Recycle bin; the stock leaves with it ────────────────

rawMaterialRoute.delete("/:id", async (c) => {
  const idParsed = idSchema.safeParse(c.req.param("id"));
  const scope = companyScopeQuerySchema.safeParse(c.req.query());
  if (!idParsed.success || !scope.success)
    return apiError(c, "invalid_request", 400);
  const result = await deleteRawEntry(
    getDb(c.env),
    c.get("auth"),
    idParsed.data,
    scope.data.company,
  );
  if (result.status === "not_found") return apiError(c, "not_found", 404);
  return c.body(null, 204);
});

// ── History — every version, newest first ──────────────────────────────────

rawMaterialRoute.get("/:id/history", async (c) => {
  const idParsed = idSchema.safeParse(c.req.param("id"));
  const scope = companyScopeQuerySchema.safeParse(c.req.query());
  if (!idParsed.success || !scope.success)
    return apiError(c, "invalid_request", 400);
  const id = idParsed.data;
  const db = getDb(c.env);
  const [liveRows, rows] = await Promise.all([
    db
      .select({ id: rawEntries.id })
      .from(rawEntries)
      .innerJoin(batches, eq(batches.id, rawEntries.batchId))
      .where(
        and(
          eq(rawEntries.id, id),
          isNull(rawEntries.deletedAt),
          scope.data.company !== undefined
            ? eq(batches.companyId, scope.data.company)
            : undefined,
        ),
      ),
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
  const scope = companyScopeQuerySchema.safeParse(c.req.query());
  const version = Number(c.req.param("version"));
  if (
    !idParsed.success ||
    !scope.success ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    version > 2_147_483_647
  ) {
    return apiError(c, "invalid_request", 400);
  }
  const result = await restoreRawEntryVersion(
    getDb(c.env),
    c.get("auth"),
    idParsed.data,
    version,
    scope.data.company,
  );
  // A missing receipt or version already threw `HistoryError("not_found", 404)`.
  if (result.status === "unreadable")
    return apiError(c, "internal_server_error", 500);
  return c.json({ entry: result.entry });
});
