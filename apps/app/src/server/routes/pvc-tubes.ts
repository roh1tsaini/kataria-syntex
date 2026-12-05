import { Hono } from "hono";
import { object, string } from "zod";
import {
  pvcTubeEntryInputSchema,
  pvcTubeItemInputSchema,
  pvcTubeItemsSchema,
  pvcTubeLedgerSchema,
} from "@kataria-syntex/shared/pvc-tubes";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { getDb } from "../lib/db";
import { apiError } from "../lib/api-error";
import { readJson } from "../lib/validate";
import { readStockOperationReference } from "../lib/stock-operation-request";
import { OperationError } from "../lib/stock-operation";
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

pvcTubesRoute.get("/items/:id", async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  if (!params.success) return apiError(c, "invalid_request");
  return c.json(
    pvcTubeLedgerSchema.parse(
      await readPvcTubeLedger(getDb(c.env), params.data.id),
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
