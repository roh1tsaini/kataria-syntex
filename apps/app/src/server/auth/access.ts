import { createMiddleware } from "hono/factory";
import {
  canDelete,
  canEdit,
  canView,
  isManager,
  type AccessArea,
  type AccessHolder,
} from "@kataria-syntex/shared/access";
import type { Env } from "../env";
import { apiError } from "../lib/api-error";
import type { AuthVariables } from "./session";

/**
 * Server-side access checks. They run after requireAuth on the role and access
 * read with the session. An access change raises the person's authVersion, so
 * businessTransaction rejects a write that started under the old access.
 */
export function requireAccess(allowed: (user: AccessHolder) => boolean) {
  return createMiddleware<{ Bindings: Env; Variables: AuthVariables }>(
    async (c, next) => {
      if (!allowed(c.get("auth"))) return apiError(c, "forbidden", 403);
      await next();
    },
  );
}

export const requireView = (...areas: AccessArea[]) =>
  requireAccess((user) => areas.some((area) => canView(user, area)));
export const requireEdit = (area: AccessArea) =>
  requireAccess((user) => canEdit(user, area));
export const requireDelete = (area: AccessArea) =>
  requireAccess((user) => canDelete(user, area));
export const requireManager = requireAccess(isManager);
