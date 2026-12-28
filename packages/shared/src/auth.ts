import type { AuthUser } from "./auth-core";
export {
  formatLoginCode,
  isLoginCode,
  LOGIN_CODE_ALPHABET,
  LOGIN_CODE_LENGTH,
  normalizeLoginCode,
  parseAuthUser,
  parseUserStatus,
  type AuthUser,
  type UserStatus,
} from "./auth-core";

export type AuthConfig = {
  turnstileSiteKey: string | null;
};

/** The payload every successful sign-in returns, whatever the method. */
export type AuthSessionPayload = { user: AuthUser; token: string };

// Unified code login: one sign-in screen and one code flow.
//
// The start response is deliberately identical for known and unknown
// identifiers, so it reveals neither existence nor account details. Codes are
// 8 capitals and digits (LOGIN_CODE_ALPHABET). Delivery is server-side only: the code
// goes to Telegram; the
// client never learns which happened, and user-facing copy stays neutral
// ("Enter code"), never naming the delivery channel.
//
// Device info travels in the standard device headers (X-Device-Label,
// X-Device-Fingerprint, X-Platform, User-Agent) on both calls; the ticket
// issued at start binds the installation id the claim must present.

/** POST /api/auth/login/start */
export type LoginStartRequest = {
  /** Email or phone, entered in one box. */
  identifier: string;
  requestId: string;
  claimSecret: string;
  turnstileToken?: string;
};

/** Generic challenge handle; the same shape for every identifier. */
export type LoginStartResult = {
  requestId: string;
  expiresAt: string;
  ticket: string;
};

/** Client-held challenge: the start result plus the secret that never leaves the device. */
export type LoginChallenge = LoginStartResult & { claimSecret: string };

/** POST /api/auth/login/claim */
export type LoginClaimRequest = {
  requestId: string;
  claimSecret: string;
  /** The code, already passed through normalizeLoginCode. */
  code: string;
  ticket: string;
};

// QR sign-in: self-login only. A signed-in user approves their own new device.
// The waiting device shows a 16-character code; the approving device confirms
// the last 4 characters (suffix) on scan. Approval grants the session
// directly; there is no code step inside the QR flow.

/** POST /api/auth/qr/start */
export type QrLoginStartRequest = {
  turnstileToken?: string;
};

export type QrLoginStartResult = {
  code: string;
  claimSecret: string;
  /** URL the QR encodes; it carries the request id, never the code. */
  payload: string;
  expiresAt: string;
  ticket: string;
};

/** POST /api/auth/qr/status */
export type QrLoginStatusRequest = {
  code: string;
  claimSecret: string;
  ticket: string;
};

export type QrClaimResult =
  | { status: "pending"; reason?: "invalid_proof" }
  | { status: "expired" | "not_found" }
  | ({ status: "ok" } & AuthSessionPayload);

/**
 * POST /api/auth/qr/approve. Approve by request id plus the code suffix shown
 * on the waiting device, or by the full code. The approver is always the
 * signed-in session and approves only their own sign-in request.
 */
export type QrApproveRequest =
  { id: string; suffix: string } | { code: string };

export type QrApproveOutcome = {
  grantedTo: string;
  grantedName: string | null;
  grantedSelf: boolean;
};
