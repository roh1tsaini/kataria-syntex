import type { ApiCode } from "@kataria-syntex/shared/errors";

/**
 * Auth errors carry machine-readable codes only; routes render them through
 * apiError or the app onError handler. Copy rule for every user-facing
 * message on auth and code paths: never name a delivery channel and never
 * reveal whether an account exists or a code was delivered. Say "code" and
 * keep failures generic.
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
