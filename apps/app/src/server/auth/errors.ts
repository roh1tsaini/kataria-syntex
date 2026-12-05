import type { ApiCode } from "@kataria-syntex/shared/errors";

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
