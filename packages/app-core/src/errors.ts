import type { ApiCode } from "@kataria-syntex/shared/errors";
import { ApiError } from "./api";

/** Codes this layer generates itself — never emitted by the server. */
type ClientCode = "network_error" | "timeout" | "http_500" | "http_502";

/** The same server-side failure, reached two ways: http_500 when a route
 *  crashed before naming a code, internal_server_error when it named one. */
const SERVER_FAULT_MESSAGE =
  "Something went wrong on our side. Try again in a moment.";

const CLIENT_MESSAGES = {
  network_error:
    "Could not reach the server. Check your connection and try again.",
  timeout: "The server took too long to respond. Try again.",
  http_500: SERVER_FAULT_MESSAGE,
  http_502: "The server is not responding right now. Try again in a moment.",
} satisfies Record<ClientCode, string>;

const SERVER_MESSAGES = {
  stock_unavailable:
    "That quantity is no longer available. Refresh the stock and try again.",
  job_work_conflict:
    "This send-out changed. Reload it before receiving more yarn.",
  invalid_job_work:
    "Check the quantities, dates and selections on this form, then save again.",
  return_correction_required:
    "Give a reason to change return weights, recovery status or an existing match.",
  worker_send_closed:
    "This send is closed. Mark the returned portion as recovered missing yarn if that is what arrived.",
  missing_quantity_required:
    "Enter a known missing quantity, or choose the whole remaining case.",
  missing_quantity_exceeds_balance:
    "That quantity is more than the missing yarn you selected. Check the amount and try again.",
  missing_case_conflict:
    "This missing-yarn case changed or is already resolved. Reload it before continuing.",
  missing_responsibility_open:
    "Missing yarn is still open. Choose Nothing remains there, or settle the missing cases before closing.",
  stock_already_moved:
    "This stock has been used or checked. Keep its recorded owner and denier.",
  order_revision_conflict:
    "This order changed. Reload it before saving your changes.",
  colour_program_revision_conflict:
    "This color program entry changed. Reload it before saving your changes.",
  invalid_order_transition:
    "This order cannot move to that status. Reload it and check each line's status.",
  stock_revision_conflict:
    "This stock changed. Reload it and check the remaining quantity again.",
  stock_check_required:
    "Check how much stock is left at this source before moving more.",
  weight_correction_required:
    "Use Fix receipt weight and give a reason to change weights already in use.",
  history_preparing:
    "Change history is being prepared. Your form is kept; try again shortly.",
  history_version_exhausted:
    "This record has reached its change limit. Ask the owner to check it.",
  operation_stock_unavailable:
    "That stock is no longer available in this quantity. Reload the entry and check the amount.",
  operation_stock_changed:
    "The stock details changed. Choose the source again.",
  operation_stock_in_use:
    "A saved movement already uses one or more of these boxes. Keep their source, lot, color, denier and weights.",
  operation_number_unavailable:
    "This numbering series has run out. Ask the owner to check the numbering settings.",
  operation_revision_changed:
    "This entry changed. Reopen it before saving your changes.",
  operation_challan_reason_required:
    "Enter a reason for the amendment. The challan type and number stay the same.",
  operation_recipe_limit:
    "This shade has reached its recipe limit. Remove one before adding another.",
  operation_conflict:
    "This entry was already saved with different details. Check the saved entry before saving again.",
  operation_expired:
    "The earlier save can no longer be confirmed. Check the saved entry before saving again.",
  master_name_taken:
    "This name is already in the list. Open that record or use another name.",
  invalid_request: "Check the form fields and try again.",
  invalid_identifier: "Enter a valid username, mobile number or email address.",
  not_found:
    "This record could not be found. Refresh the list; it may have been deleted.",
  forbidden: "You don't have permission to do this. Ask the owner for access.",
  unauthorized: "Your session expired. Sign in again.",
  // auth / otp
  invalid_code: "That code was not accepted. Check it and try again.",
  rate_limited: "Too many attempts. Wait a moment and try again.",
  auth_not_ready: "Sign-in is not ready. Ask the owner to set it up.",
  recent_totp_required: "Confirm with your authenticator code to continue.",
  turnstile_required: "Complete the browser security check.",
  turnstile_failed: "The browser security check expired. Try again.",
  // qr login
  qr_code_invalid: "That code is not valid or was already used.",
  qr_code_expired: "That code has expired. Request a new one.",
  qr_code_mismatch: "That code doesn't match. Check the other device's screen.",
  qr_already_approved:
    "This code was already approved. Check the other device; it may be signed in now.",
  qr_rate_limited: "Too many attempts. Wait a moment and try again.",
  internal_server_error: SERVER_FAULT_MESSAGE,
  // updates — the blocking update gate handles this code; the entry only
  // satisfies the exhaustive Record for toasts that never special-case it.
  update_required: "This version is no longer supported. Update the app.",
} satisfies Record<ApiCode, string>;

/**
 * Drift check: every server code has a message and every message maps to a
 * live code — adding a code on either side without the other fails
 * typecheck. Codes with no server emitter are deleted here and in ApiCode,
 * never kept just in case.
 */
const MESSAGES = { ...CLIENT_MESSAGES, ...SERVER_MESSAGES } satisfies Record<
  ApiCode | ClientCode,
  string
>;

export function friendlyError(
  err: unknown,
  fallback = "Something went wrong. Try again.",
): string {
  if (err instanceof ApiError) {
    const key = err.code as keyof typeof MESSAGES;
    return MESSAGES[key] ?? fallback;
  }
  // Offline and proxy failures never reach the server — say so directly.
  if (err instanceof TypeError) return MESSAGES.network_error;
  return fallback;
}
