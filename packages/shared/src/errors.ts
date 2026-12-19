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
  "order_revision_conflict",
  "invalid_order_transition",
  "history_preparing",
  "history_version_exhausted",
  "operation_stock_unavailable",
  "operation_stock_changed",
  "operation_stock_in_use",
  "operation_number_unavailable",
  "operation_revision_changed",
  "operation_challan_reason_required",
  "operation_recipe_limit",
  "operation_job_work_unavailable",
  "operation_conflict",
  "operation_expired",
  "master_name_taken",
  // auth / identity
  "invalid_identifier",
  "invalid_code",
  "auth_not_ready",
  // A sensitive owner action needs a fresh proof code first: the client runs
  // POST /api/auth/owner/proof/start, then /verify, then retries the action.
  "owner_proof_required",
  "turnstile_required",
  "turnstile_failed",
  // qr login
  "qr_code_invalid",
  "qr_code_expired",
  "qr_code_mismatch",
  "qr_already_approved",
  "qr_rate_limited",
  // updates: the API carries no backward compatibility; a client below the
  // released minAppVersion gets this on every call (see AGENTS.md Section 4.0.1)
  "update_required",
] as const;

export type ApiCode = (typeof API_CODES)[number];
