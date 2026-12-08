import { Hono } from "hono";
import { coerce, iso, object, string, uuid } from "zod";
import {
  pvcTubeEntryInputSchema,
  pvcTubeEntrySaveSchema,
  pvcTubeItemInputSchema,
  pvcTubeItemSaveSchema,
  pvcTubeItemsSchema,
  pvcTubeLedgerPageSchema,
  pvcTubeLedgerSchema,
} from "@kataria-syntex/shared/pvc-tubes";
import {
  PVC_TUBE_ENTRY_OPERATION_SCOPE,
  PVC_TUBE_ITEM_OPERATION_SCOPE,
} from "@kataria-syntex/shared/pvc-tubes-core";
import { isCanonicalUtcTimestamp } from "@kataria-syntex/shared/stock-operation-core";
import { requireAuth } from "../auth/session";
import {
  businessTransaction,
  requireWorkPermission,
} from "../auth/permissions";
import { getDb } from "../lib/db";
import { apiError } from "../lib/api-error";
import { readJson } from "../lib/validate";
import { readStockOperationReference } from "../lib/stock-operation-request";
import {
  getStockOperation,
  isExpiredIntentResolutionWindow,
  OperationError,
  resolveRawStockOperationLookup,
} from "../lib/stock-operation";
import {
  listPvcTubeItems,
  PvcTubeError,
  readPvcTubeLedger,
  saveNewPvcTubeEntry,
  saveNewPvcTubeItem,
  savePvcTubeEntry,
  savePvcTubeItem,
} from "../modules/pvc-tubes";
import type { AuthEnv } from "./auth-shared";

const itemIdSchema = string().trim().min(1).max(36).toLowerCase();
const paramsSchema = object({ id: itemIdSchema });
const operationIdSchema = uuid();
const operationLookupQuerySchema = object({
  createdAt: string()
    .refine(isCanonicalUtcTimestamp, "Expected a canonical UTC ISO timestamp.")
    .optional(),
}).strict();
const ledgerQuerySchema = object({
  limit: coerce.number().int().min(1).max(100).optional(),
  beforeDate: iso.date().optional(),
  beforeCreatedAt: iso.datetime().optional(),
  beforeId: itemIdSchema.optional(),
});

export const pvcTubesRoute = new Hono<AuthEnv>();
pvcTubesRoute.use("*", requireAuth);
// Managing tubes includes reading them; stock viewers read them read-only.
pvcTubesRoute.use("*", requireWorkPermission("pvc.manage"));
pvcTubesRoute.onError((error, c) => {
  if (error instanceof PvcTubeError)
    return apiError(c, error.code, error.code === "not_found" ? 404 : 400);
  if (error instanceof OperationError) {
    if (error.code === "operation_invalid")
      return apiError(c, "invalid_request");
    if (error.code === "operation_corrupt")
      return apiError(c, "internal_server_error", 500);
    return apiError(c, error.code, 409);
  }
  throw error;
});

pvcTubesRoute.get("/items", async (c) => {
  return c.json(pvcTubeItemsSchema.parse(await listPvcTubeItems(getDb(c.env))));
});

// Operation receipt lookup — only the caller's own tube-create receipts.
// Registered before "/items/:id" so the literal segment wins.
pvcTubesRoute.get("/operations/:id", async (c) => {
  const id = c.req.param("id");
  const query = operationLookupQuerySchema.safeParse(c.req.query());
  if (
    !operationIdSchema.safeParse(id).success ||
    id !== id.toLowerCase() ||
    !query.success
  ) {
    return apiError(c, "invalid_request");
  }
  const db = getDb(c.env);
  const auth = c.get("auth");
  const requestedCreatedAt = query.data.createdAt;
  const found =
    requestedCreatedAt && isExpiredIntentResolutionWindow(requestedCreatedAt)
      ? await businessTransaction(db, auth, "pvc.manage", (tx) =>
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
      id,
      createdAt: found.createdAt,
    });
  }
  if (
    found.status === "unknown" ||
    ![PVC_TUBE_ITEM_OPERATION_SCOPE, PVC_TUBE_ENTRY_OPERATION_SCOPE].includes(
      found.scope,
    )
  ) {
    return c.json({ status: "unknown" });
  }
  const parsed =
    found.scope === PVC_TUBE_ITEM_OPERATION_SCOPE
      ? pvcTubeItemSaveSchema.safeParse(found.result)
      : pvcTubeEntrySaveSchema.safeParse(found.result);
  if (!parsed.success) throw new OperationError("operation_corrupt", 500);
  return c.json({
    status: "committed",
    scope: found.scope,
    createdAt: found.createdAt,
    result: parsed.data,
  });
});

pvcTubesRoute.get("/items/:id", async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  const query = ledgerQuerySchema.safeParse(c.req.query());
  if (!params.success || !query.success) return apiError(c, "invalid_request");
  const { limit, beforeDate, beforeCreatedAt, beforeId } = query.data;
  // The ledger keyset is all-or-nothing: a date and id without the creation
  // time would skip entries that share the date.
  const cursorProvided = [beforeDate, beforeCreatedAt, beforeId].filter(
    (value) => value !== undefined,
  ).length;
  if (cursorProvided !== 0 && cursorProvided !== 3)
    return apiError(c, "invalid_request");
  const db = getDb(c.env);
  if (limit === undefined && beforeDate === undefined) {
    return c.json(
      pvcTubeLedgerSchema.parse(await readPvcTubeLedger(db, params.data.id)),
    );
  }
  return c.json(
    pvcTubeLedgerPageSchema.parse(
      await readPvcTubeLedger(db, params.data.id, {
        limit,
        ...(beforeDate !== undefined &&
        beforeCreatedAt !== undefined &&
        beforeId !== undefined
          ? { cursor: { beforeDate, beforeCreatedAt, beforeId } }
          : {}),
      }),
    ),
  );
});

pvcTubesRoute.post("/items", async (c) => {
  const body = await readJson(c.req, pvcTubeItemInputSchema);
  if (!body) return apiError(c, "invalid_request");
  return c.json(
    {
      item: (
        await saveNewPvcTubeItem(
          getDb(c.env),
          body,
          c.get("auth"),
          readStockOperationReference(c.req.raw.headers),
        )
      ).item,
    },
    201,
  );
});

pvcTubesRoute.put("/items/:id", async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  const body = await readJson(c.req, pvcTubeItemInputSchema);
  if (!params.success || !body) return apiError(c, "invalid_request");
  return c.json(
    await savePvcTubeItem(getDb(c.env), params.data.id, body, c.get("auth")),
  );
});

pvcTubesRoute.post("/items/:id/entries", async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  const body = await readJson(c.req, pvcTubeEntryInputSchema);
  if (!params.success || !body) return apiError(c, "invalid_request");
  if (body.itemId !== params.data.id) return apiError(c, "invalid_request");
  return c.json(
    await saveNewPvcTubeEntry(
      getDb(c.env),
      body,
      c.get("auth"),
      readStockOperationReference(c.req.raw.headers),
    ),
    201,
  );
});

pvcTubesRoute.put("/entries/:id", async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  const body = await readJson(c.req, pvcTubeEntryInputSchema);
  if (!params.success || !body) return apiError(c, "invalid_request");
  return c.json(
    await savePvcTubeEntry(getDb(c.env), params.data.id, body, c.get("auth")),
  );
});
