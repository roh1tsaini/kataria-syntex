/**
 * Per-request version gate: the runtime half of the no-backward-compat
 * contract (AGENTS.md Section 4.0.1). Every API call carries the client's version in
 * X-App-Version; below minAppVersion the server answers 426 update_required
 * so a stale native client shows the blocking update dialog instead of a
 * pile of parse failures after a breaking deploy.
 *
 * Exempt from the gate: the health probes (updaters and monitors poll
 * them before anything else), the sign-in configuration and sign-out.
 * The profile read and every sign-in step are gated: a client that cannot
 * read the current profile treats it as a dead session, so it must see the
 * update dialog before it signs its person out or spends a code.
 */
import type { MiddlewareHandler } from "hono";
import { compareSemver } from "@kataria-syntex/shared/semver";
import type { Env } from "../env";
import { MIN_APP_VERSION, VERSION_GATE_ENABLED } from "./app-version";
import { apiError } from "./api-error";

/** Exact paths an outdated client may still reach below the floor. */
const EXEMPT_PATHS = new Set([
  "/api/health",
  "/api/auth/config",
  "/api/auth/logout",
]);

export const versionGate: MiddlewareHandler<{ Bindings: Env }> = async (
  c,
  next,
) => {
  if (!VERSION_GATE_ENABLED) return next();

  if (EXEMPT_PATHS.has(c.req.path)) return next();

  const clientVersion = c.req.header("X-App-Version");
  // Requests without X-App-Version or below the minimum version must update.
  if (!clientVersion || compareSemver(clientVersion, MIN_APP_VERSION) < 0) {
    return apiError(c, "update_required", 426, {
      minVersion: MIN_APP_VERSION,
    });
  }
  return next();
};
