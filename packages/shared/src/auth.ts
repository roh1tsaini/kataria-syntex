import {
  parseAuthUser,
  parseUserRole,
  type AuthUser,
  type UserRole,
} from "./auth-core";
import type { WorkRoleAccess } from "./work-role-core";
export {
  parseAuthUser,
  parseUserRole,
  type AuthUser,
  type UserRole,
} from "./auth-core";
export type AuthConfig = {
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
  purpose: "owner";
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
