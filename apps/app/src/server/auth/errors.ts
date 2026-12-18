import type { ApiCode } from "@kataria-syntex/shared/errors";

/**
 * Auth errors carry machine-readable codes only; routes render them through
 * apiError or the app onError handler. Copy rule for every user-facing
 * message on auth, code and owner-proof paths: never name a delivery channel
 * or an authenticator app, and never reveal whether an account exists or a
 * code was delivered. Say "code" / "Enter code" and keep failures generic.
 */

export class AuthorizationError extends Error {
  readonly code = "forbidden";
  constructor() {
    super("forbidden");
  }
}

export class AuthFlowError extends Error {
  constructor(
    readonly code: ApiCode,
    readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 502 | 503 = 400,
  ) {
    super(code);
  }
}

/**
 * A sensitive owner action needs a fresh step-up proof code first. The
 * client runs POST /api/auth/owner/proof/start, then /verify, then retries
 * the action. The wire code is neutral: it names no delivery channel.
 */
export class RecentOwnerProofRequiredError extends AuthFlowError {
  constructor() {
    super("owner_proof_required", 403);
  }
}
