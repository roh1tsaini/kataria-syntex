import { Hono } from "hono";
import { coerce, object, strictObject, string } from "zod";
import {
  masterInputSchema,
  masterKindSchema,
  newMaster,
} from "@kataria-syntex/shared/masters";
import {
  masterRegisterCriteriaSchema,
  masterRegisterCursorSchema,
} from "@kataria-syntex/shared/register-page";
import { requireAuth } from "../auth/session";
import { requireWorkPermission } from "../auth/permissions";
import { HistoryError } from "../lib/history";
import { getDb } from "../lib/db";
import { apiError } from "../lib/api-error";
import { readJson } from "../lib/validate";
import { listDyeSuggestions } from "../modules/dye-catalog";
import { masterRegister } from "../modules/master-register";
import { readScopedCursor, registerScope } from "../lib/register-read";
import {
  listMasters,
  listPartyMasters,
  masterHistory,
  MasterError,
  saveMaster,
} from "../modules/masters";
import type { AuthEnv } from "./auth-shared";

const paramsSchema = object({
  kind: masterKindSchema,
  id: string().trim().min(1).max(36),
});
const dyeQuerySchema = strictObject({
  q: string().trim().max(120).default(""),
});
export const mastersRoute = new Hono<AuthEnv>();
mastersRoute.use("*", requireAuth);
mastersRoute.use(
  "*",
  requireWorkPermission("masters.manage", { referenceRead: true }),
);
mastersRoute.onError((error, c) => {
  if (error instanceof HistoryError)
    return c.json({ error: error.code }, error.status);
  if (error instanceof MasterError)
    return apiError(c, error.code, error.code === "not_found" ? 404 : 400);
  throw error;
});
mastersRoute.get("/dye-suggestions", async (c) => {
  const query = dyeQuerySchema.safeParse(c.req.query());
  if (!query.success) return apiError(c, "invalid_request");
  return c.json({
    suggestions: await listDyeSuggestions(getDb(c.env), query.data.q),
  });
});
mastersRoute.get("/:kind", async (c) => {
  const kind = masterKindSchema.safeParse(c.req.param("kind"));
  if (!kind.success) return apiError(c, "invalid_request");
  const db = getDb(c.env);
  // Color pickers never read recipes: `?summary=1` keeps the large recipe
  // JSON out of the transfer. Other kinds ignore the flag.
  const summary = kind.data === "color" && c.req.query("summary") === "1";
  return c.json({
    records:
      kind.data === "party"
        ? await listPartyMasters(db)
        : await listMasters(
            db,
            kind.data,
            undefined,
            summary ? { includeRecipes: false } : undefined,
          ),
  });
});
// Register and history reads serve the Masters workspace, gated to View stock
// or Manage masters; the picker lists and detail above stay reference reads so
// assigned roles can use masters inside their own forms.
mastersRoute.get(
  "/:kind/register",
  requireWorkPermission("masters.manage"),
  async (c) => {
    const kind = masterKindSchema.safeParse(c.req.param("kind"));
    const criteria = masterRegisterCriteriaSchema.safeParse(c.req.query());
    if (!kind.success || !criteria.success)
      return apiError(c, "invalid_request");
    const scope = await registerScope(
      c.get("auth"),
      `master:${kind.data}`,
      criteria.data,
    );
    const cursor = readScopedCursor(
      c.req.query("cursor"),
      scope,
      masterRegisterCursorSchema,
    );
    if (cursor === null) return apiError(c, "invalid_request");
    return c.json(
      await masterRegister(
        getDb(c.env),
        kind.data,
        criteria.data,
        scope,
        cursor,
      ),
    );
  },
);
mastersRoute.get("/:kind/:id", async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  if (!params.success) return apiError(c, "invalid_request");
  const { kind, id } = params.data;
  const db = getDb(c.env);
  const [record] =
    kind === "party"
      ? await listPartyMasters(db, id)
      : await listMasters(db, kind, id);
  if (!record) return apiError(c, "not_found", 404);
  return c.json({ record });
});
mastersRoute.post("/:kind", async (c) => {
  const kind = masterKindSchema.safeParse(c.req.param("kind"));
  const body = await readJson(c.req, masterInputSchema);
  if (!kind.success || !body || body.kind !== kind.data)
    return apiError(c, "invalid_request");
  return c.json(
    { record: await saveMaster(getDb(c.env), body, c.get("auth")) },
    201,
  );
});
mastersRoute.put("/:kind/:id", async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  const body = await readJson(c.req, masterInputSchema);
  if (!params.success || !body || body.kind !== params.data.kind)
    return apiError(c, "invalid_request");
  return c.json({
    record: await saveMaster(getDb(c.env), body, c.get("auth"), params.data.id),
  });
});
mastersRoute.get(
  "/:kind/:id/history",
  requireWorkPermission("masters.manage"),
  async (c) => {
    const params = paramsSchema.safeParse(c.req.param());
    if (!params.success) return apiError(c, "invalid_request");
    const db = getDb(c.env);
    const exists =
      params.data.kind === "party"
        ? (await listPartyMasters(db, params.data.id))[0]
        : (await listMasters(db, params.data.kind, params.data.id))[0];
    if (!exists) return apiError(c, "not_found", 404);
    return c.json({
      versions: await masterHistory(db, params.data.kind, params.data.id),
    });
  },
);
mastersRoute.post("/:kind/:id/versions/:version/restore", async (c) => {
  const params = paramsSchema
    .extend({ version: coerce.number().int().positive() })
    .safeParse(c.req.param());
  if (!params.success) return apiError(c, "invalid_request");
  return c.json({
    record: await saveMaster(
      getDb(c.env),
      newMaster(params.data.kind),
      c.get("auth"),
      params.data.id,
      params.data.version,
    ),
  });
});
