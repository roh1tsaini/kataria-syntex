/**
 * Per-request version gate — the runtime half of the no-backward-compat
 * contract (AGENTS.md Section 4.0.1). Every API call carries the client's version in
 * X-App-Version; below minAppVersion the server answers 426 update_required
 * so a stale native client shows the blocking update dialog instead of a
 * pile of parse failures after a breaking deploy.
 *
 * Exempt from the gate: the health probes (updaters and monitors poll
 * them before anything else) and only the unauthenticated auth entry
 * points plus session display/sign-out (config, me, logout) that an
 * outdated client needs to show the update dialog or sign out.
 * Authenticated security-admin endpoints (staff, work-roles,
 * telegram-admins, management-events, qr approve/info, staff-login
 * codes, devices, owner TOTP verify) are deliberately NOT exempt: a
 * client below the floor gets 426 there like everywhere else.
 */
import type { MiddlewareHandler } from "hono";
import { compareSemver } from "@kataria-syntex/shared/semver";
import type { Env } from "../env";
import { MIN_APP_VERSION, VERSION_GATE_ENABLED } from "./app-version";
import { apiError } from "./api-error";

/** Exact paths an outdated client may still reach below the floor. */
const EXEMPT_PATHS = new Set([
  "/api/health",
  "/api/health/ready",
  "/api/auth/config",
  "/api/auth/me",
  "/api/auth/logout",
  "/api/auth/staff-login/start",
  "/api/auth/staff-login/claim",
  "/api/auth/owner/enrollment/start",
  "/api/auth/owner/enrollment/confirm",
  "/api/auth/owner/prove",
  "/api/auth/qr/start",
  "/api/auth/qr/status",
]);

export const versionGate: MiddlewareHandler<{ Bindings: Env }> = async (
  c,
  next,
) => {
  if (!VERSION_GATE_ENABLED) return next();

  if (EXEMPT_PATHS.has(c.req.path)) return next();

  const clientVersion = c.req.header("X-App-Version");
  // No header = pre-gate client (old build) or a curl — same answer: update.
  if (!clientVersion || compareSemver(clientVersion, MIN_APP_VERSION) < 0) {
    return apiError(c, "update_required", 426, {
      minVersion: MIN_APP_VERSION,
    });
  }
  return next();
};
