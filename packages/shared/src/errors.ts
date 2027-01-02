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
  "operation_number_unavailable",
  "operation_revision_changed",
  "challan_type_fixed",
  "challan_type_missing",
  "challan_type_taken",
  "challan_type_ready",
  "challan_draft_empty",
  "challan_number_used",
  "challan_number_taken",
  "order_number_used",
  "operation_conflict",
  "operation_expired",
  "lot_number_taken",
  "lot_in_use",
  "rejects_changed",
  "master_name_taken",
  "color_recipe_taken",
  "color_recipe_master_binned",
  "last_company_delete",
  "ai_connections_off",
  // printing on another PC
  "print_station_offline",
  "print_printer_changed",
  "print_unavailable",
  // auth / identity
  "invalid_identifier",
  "invalid_code",
  "auth_not_ready",
  "turnstile_required",
  "turnstile_failed",
  // users
  "user_identifier_taken",
  "user_blocked",
  "last_admin",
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
