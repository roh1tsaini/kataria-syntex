/**
 * Every machine-readable error code the API can emit in `{ error: "code" }`
 * bodies. Single source of truth: the server's `apiError()` helper and the
 * client's message map are both typed against this union, so adding a code
 * on one side without the other fails typecheck.
 */
const API_CODES = [
  // generic
  "invalid_request",
  "unauthorized",
  "forbidden",
  "not_found",
  "rate_limited",
  "internal_server_error",
  "stock_unavailable",
  "job_work_conflict",
  "invalid_job_work",
  "return_correction_required",
  "worker_send_closed",
  "missing_quantity_required",
  "missing_quantity_exceeds_balance",
  "missing_case_conflict",
  "missing_responsibility_open",
  "stock_already_moved",
  "stock_revision_conflict",
  "stock_check_required",
  "weight_correction_required",
  "history_preparing",
  "history_version_exhausted",
  "operation_conflict",
  "operation_expired",
  // auth / identity
  "invalid_identifier",
  "unknown_identifier",
  "invalid_credentials",
  "wrong_password",
  "invalid_code",
  "user_exists",
  "registration_closed",
  "auth_not_ready",
  "totp_required",
  "recent_totp_required",
  "approval_required",
  "turnstile_required",
  "turnstile_failed",
  // otp
  "otp_expired",
  "otp_attempts_exhausted",
  "otp_not_found",
  "otp_not_verified",
  "otp_resend_cooldown",
  "otp_rate_limit_hourly",
  "otp_rate_limit_daily",
  "otp_rate_limit_ip",
  "otp_budget_exhausted",
  "otp_send_failed",
  "password_login_rate_limited",
  "password_change_rate_limited",
  // qr login
  "qr_code_invalid",
  "qr_code_expired",
  "qr_code_mismatch",
  "qr_already_approved",
  "qr_rate_limited",
  // updates — the API carries no backward compatibility; a client below the
  // released minAppVersion gets this on every call (see AGENTS.md Section 4.0.1)
  "update_required",
] as const;

export type ApiCode = (typeof API_CODES)[number];
