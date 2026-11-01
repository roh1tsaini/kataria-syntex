export type UserRole = "super_admin" | "admin" | "packer";

export type AuthUser = {
  id: string;
  phone: string | null;
  email: string | null;
  name: string;
  role: UserRole;
  permissionVersion: number;
};
export type AuthConfig = {
  registrationEnabled: boolean;
  turnstileSiteKey: string | null;
};
export type SignInRequest = {
  code: string;
  claimSecret: string;
  payload: string;
  expiresAt: string;
  ticket: string;
};
export type StartSignIn = {
  identifier?: string;
  purpose?: "staff" | "owner";
  turnstileToken?: string;
};
export type StaffEnrollmentRequest = {
  identifier: string;
  name: string;
  turnstileToken?: string;
};
export type OwnerEnrollmentProof = {
  identifier: string;
  code: string;
  claimSecret: string;
};
export type ConfirmOwnerEnrollment = OwnerEnrollmentProof & {
  requestId: string;
  totp: string;
  ticket: string;
};
export type OwnerLoginProofResult = {
  status: "pending" | "approved";
  expiresAt: string;
  delivery?: "delivered" | "unavailable";
};
export type AuthSessionPayload = { user: AuthUser; token: string };
export type QrClaimResult =
  | {
      status: "pending";
      reason?: "otp_required" | "otp_expired" | "invalid_proof";
    }
  | { status: "expired" | "not_found" }
  | ({ status: "ok" } & AuthSessionPayload);
export type QrApproveOutcome = {
  grantedTo: string;
  grantedName: string | null;
  grantedSelf: boolean;
  otp?: string;
  delivery: "delivered" | "uncertain" | "failed" | null;
};
export type OwnerEnrollment = {
  requestId: string;
  secret: string;
  uri: string;
  expiresAt: string;
  ticket: string;
};
export type StaffAccount = {
  id: string;
  name: string;
  phone: string | null;
  role: UserRole | null;
  status: "active" | "pending" | "disabled";
  permissionVersion: number;
};
export type StaffDevice = {
  id: string;
  label: string;
  platform: string;
  lastSeenAt: string;
  revokedAt: string | null;
};

export function parseUserRole(value: unknown): UserRole | null {
  return value === "super_admin" || value === "admin" || value === "packer"
    ? value
    : null;
}

/** Cached and network profiles use the same role boundary. An old profile cannot default to business access. */
export function parseAuthUser(value: unknown): AuthUser | null {
  if (!value || typeof value !== "object") return null;
  const user = value as Record<string, unknown>;
  const role = parseUserRole(user.role);
  if (
    !role ||
    typeof user.id !== "string" ||
    !user.id ||
    user.id.length > 36 ||
    typeof user.name !== "string" ||
    !user.name ||
    user.name.length > 100 ||
    (user.phone !== null && typeof user.phone !== "string") ||
    (typeof user.phone === "string" && user.phone.length > 20) ||
    (user.email !== null && typeof user.email !== "string") ||
    (typeof user.email === "string" && user.email.length > 200) ||
    typeof user.permissionVersion !== "number" ||
    !Number.isSafeInteger(user.permissionVersion) ||
    user.permissionVersion < 1 ||
    user.permissionVersion > 2_147_483_647
  )
    return null;
  return {
    id: user.id,
    name: user.name,
    phone: user.phone,
    email: user.email,
    role,
    permissionVersion: user.permissionVersion,
  };
}
