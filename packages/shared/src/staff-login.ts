/**
 * The owner-only list of live sign-in codes (GET /api/auth/login/codes).
 *
 * The file keeps its historical name so the package export map stays stable,
 * but the types use unified login naming: sign-in is one flow for every role
 * now. Only staff codes are ever listed; owner codes are delivered privately
 * to the owner and never appear here.
 */

export type ActiveLoginCode = {
  requestId: string;
  userId: string;
  name: string;
  username: string | null;
  deviceLabel: string;
  expiresAt: string;
  /** Decrypted on the server for the owner only; never logged. */
  code: string;
};

export type LoginCodesPage = {
  codes: ActiveLoginCode[];
  nextCursor: string | null;
};
