import { Hono } from "hono";
import { object, string } from "zod";
import {
  masterInputSchema,
  masterKindSchema,
} from "@kataria-syntex/shared/masters";
import {
  masterRegisterCriteriaSchema,
  masterRegisterCursorSchema,
} from "@kataria-syntex/shared/register-page";
import { createMiddleware } from "hono/factory";
import {
  canDelete,
  canEdit,
  isManager,
  type AccessArea,
  type AccessHolder,
} from "@kataria-syntex/shared/access";
import type { MasterKind } from "@kataria-syntex/shared/master-kinds";
import { requireAccess, requireView } from "../auth/access";
import { requireAuth } from "../auth/session";
import { getDb } from "../lib/db";
import { apiError } from "../lib/api-error";
import { readJson } from "../lib/validate";
import { masterRegister } from "../modules/master-register";
import { readScopedCursor, registerScope } from "../lib/register-read";
import {
  deleteMaster,
  listMasters,
  listPartyMasters,
  MasterError,
  saveMaster,
} from "../modules/masters";
import type { AuthEnv } from "./auth-shared";

const paramsSchema = object({
  kind: masterKindSchema,
  id: string().trim().min(1).max(36),
});
/** The areas whose forms and prints need each list, besides Masters itself. */
const PICKER_AREAS: Record<MasterKind, AccessArea[]> = {
  company: ["challans", "job_work"],
  party: ["orders", "job_work", "challans"],
  quality: ["orders", "job_work", "challans", "tracker", "color_recipes"],
  color: ["orders", "job_work", "challans", "tracker", "color_recipes"],
  tare_item: ["job_work", "challans"],
};

const requirePickerView = createMiddleware<AuthEnv>(async (c, next) => {
  const kind = masterKindSchema.safeParse(c.req.param("kind"));
  if (!kind.success) return apiError(c, "invalid_request");
  return requireView("masters", ...PICKER_AREAS[kind.data])(c, next);
});

/** Firms are for managers only; every other master needs Masters access. */
const requireMasterWrite = (
  allowed: (user: AccessHolder, area: AccessArea) => boolean,
) =>
  createMiddleware<AuthEnv>(async (c, next) => {
    const firm = c.req.param("kind") === "company";
    return requireAccess((user) =>
      firm ? isManager(user) : allowed(user, "masters"),
    )(c, next);
  });

export const mastersRoute = new Hono<AuthEnv>();
mastersRoute.use("*", requireAuth);
mastersRoute.onError((error, c) => {
  if (error instanceof MasterError)
    return apiError(c, error.code, error.status);
  throw error;
});
mastersRoute.get("/:kind", requirePickerView, async (c) => {
  const kind = masterKindSchema.safeParse(c.req.param("kind"));
  if (!kind.success) return apiError(c, "invalid_request");
  const db = getDb(c.env);
  return c.json({
    records:
      kind.data === "party"
        ? await listPartyMasters(db)
        : await listMasters(db, kind.data, undefined),
  });
});
// Register reads serve the Masters workspace; the picker lists and detail
// above stay available for masters used inside business forms.
mastersRoute.get("/:kind/register", requireView("masters"), async (c) => {
  const kind = masterKindSchema.safeParse(c.req.param("kind"));
  const criteria = masterRegisterCriteriaSchema.safeParse(c.req.query());
  if (!kind.success || !criteria.success) return apiError(c, "invalid_request");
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
    await masterRegister(getDb(c.env), kind.data, criteria.data, scope, cursor),
  );
});
mastersRoute.get("/:kind/:id", requireView("masters"), async (c) => {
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
mastersRoute.post("/:kind", requireMasterWrite(canEdit), async (c) => {
  const kind = masterKindSchema.safeParse(c.req.param("kind"));
  const body = await readJson(c.req, masterInputSchema);
  if (!kind.success || !body || body.kind !== kind.data)
    return apiError(c, "invalid_request");
  return c.json(
    { record: await saveMaster(getDb(c.env), body, c.get("auth")) },
    201,
  );
});
mastersRoute.put("/:kind/:id", requireMasterWrite(canEdit), async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  const body = await readJson(c.req, masterInputSchema);
  if (!params.success || !body || body.kind !== params.data.kind)
    return apiError(c, "invalid_request");
  return c.json({
    record: await saveMaster(getDb(c.env), body, c.get("auth"), params.data.id),
  });
});
mastersRoute.delete("/:kind/:id", requireMasterWrite(canDelete), async (c) => {
  const params = paramsSchema.safeParse(c.req.param());
  if (!params.success) return apiError(c, "invalid_request");
  await deleteMaster(
    getDb(c.env),
    c.get("auth"),
    params.data.kind,
    params.data.id,
  );
  return c.body(null, 204);
});
