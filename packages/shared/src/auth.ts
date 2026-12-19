import type { AuthUser } from "./auth-core";
export {
  parseAuthUser,
  parseUserRole,
  type AuthUser,
  type UserRole,
} from "./auth-core";

export type AuthConfig = {
  turnstileSiteKey: string | null;
};

/** The payload every successful sign-in returns, whatever the method. */
export type AuthSessionPayload = { user: AuthUser; token: string };

// Unified code login: one sign-in screen and one code flow for every role.
//
// The start response is deliberately identical for known and unknown
// identifiers and for every role, so it reveals neither existence nor role.
// Codes are 8-digit numeric (LOGIN_OTP_LENGTH). Delivery is server-side only:
// staff codes go to the staff group, owner codes only to the owner's private
// chat; the client never learns which happened, and user-facing copy stays
// neutral ("Enter code"), never naming the delivery channel.
//
// Device info travels in the standard device headers (X-Device-Label,
// X-Device-Fingerprint, X-Platform, User-Agent) on both calls; the ticket
// issued at start binds the installation id the claim must present.

export const LOGIN_OTP_LENGTH = 8;

/** POST /api/auth/login/start */
export type LoginStartRequest = {
  /** Username, email or phone, entered in one box. */
  identifier: string;
  requestId: string;
  claimSecret: string;
  turnstileToken?: string;
};

/** Generic challenge handle; the same shape for every identifier and role. */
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
  /** The 8-digit code, see LOGIN_OTP_LENGTH. */
  code: string;
  ticket: string;
};

// QR sign-in: one flow for every role. The client never chooses a purpose;
// the server derives it from the identifier and the approving session. A
// signed-in user approves their own new device, and the configured owner can
// additionally approve a staff member's named request. Approval grants the
// session directly; there is no code step inside the QR flow.

/** POST /api/auth/qr/start */
export type QrLoginStartRequest = {
  /** Username, email or phone; omit to let the approving session decide. */
  identifier?: string;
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
 * signed-in session: users approve only their own requests, and the
 * configured owner may additionally approve a staff member's named request.
 */
export type QrApproveRequest =
  { id: string; suffix: string } | { code: string };

export type QrApproveOutcome = {
  grantedTo: string;
  grantedName: string | null;
  grantedSelf: boolean;
};

// Owner step-up proof for sensitive actions inside the app.
//
// POST /api/auth/owner/proof/start takes no body: it sends a fresh code to
// the owner only and returns when it expires. POST /api/auth/owner/proof/verify
// checks the code and stamps the session as recently proven, which sensitive
// actions then require (error code "owner_proof_required"). Codes use the same
// 8-digit format as login (LOGIN_OTP_LENGTH). There is no authenticator
// enrollment and no TOTP anywhere in this flow.

export type OwnerProofStartResult = {
  expiresAt: string;
  delivery?: "delivered" | "unavailable";
};

export type OwnerProofVerifyRequest = {
  /** The 8-digit code, see LOGIN_OTP_LENGTH. */
  code: string;
};

export type OwnerProofVerifyResult = {
  ok: true;
  /** How long the fresh proof satisfies step-up checks. */
  validForSeconds: number;
};

// Staff account administration. Registration happens only through the owner's
// registration channel (name, username, mobile and role required, email
// optional); these types serve the management surfaces around it.

export type StaffAccount = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  username: string;
  role: "staff";
  workRoleId: string | null;
  workRoleName: string | null;
  status: "active" | "pending" | "disabled";
  permissionVersion: number;
};
export type CreateStaffInput = {
  name: string;
  username: string;
  phone: string;
  email?: string | null;
  workRoleId: string;
};
export type UpdateStaffInput = Partial<CreateStaffInput> & {
  status?: "active" | "disabled";
};
export type StaffDevice = {
  id: string;
  label: string;
  platform: string;
  lastSeenAt: string;
  revokedAt: string | null;
};
