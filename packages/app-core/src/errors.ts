import type { ApiCode } from "@kataria-syntex/shared";
import { ApiError } from "./api";

/** Codes this layer generates itself — never emitted by the server. */
type ClientCode = "network_error" | "http_500" | "http_502";

/** The same server-side failure, reached two ways: http_500 when a route
 *  crashed before naming a code, internal_server_error when it named one. */
const SERVER_FAULT_MESSAGE =
  "Something went wrong on our side. Try again in a moment.";

const CLIENT_MESSAGES = {
  network_error:
    "Could not reach the server. Check your connection and try again.",
  http_500: SERVER_FAULT_MESSAGE,
  http_502: "The server is temporarily unavailable. Try again in a moment.",
} satisfies Record<ClientCode, string>;

const SERVER_MESSAGES = {
  stock_unavailable:
    "That quantity is no longer available. Refresh the stock and try again.",
  job_work_conflict:
    "This send-out changed. Reload it before receiving more yarn.",
  invalid_job_work: "Check the quantities, dates, colors and tare selections.",
  return_correction_required:
    "Give a reason to correct recorded return measurements, recovery status or an existing match.",
  worker_send_closed:
    "This send is closed. Mark the returned portion as recovered missing yarn if that is what arrived.",
  missing_quantity_required:
    "Enter a known missing quantity, or choose the whole remaining case.",
  missing_quantity_exceeds_balance:
    "That quantity exceeds the selected missing responsibility. Reload and check the amount.",
  missing_case_conflict:
    "This missing-yarn case changed or is already resolved. Reload it before continuing.",
  missing_responsibility_open:
    "Missing responsibility is still open. Record Nothing remains there, or resolve its missing cases before closing.",
  stock_already_moved:
    "This stock has been used or checked. Keep its recorded owner and denier.",
  stock_revision_conflict:
    "This stock changed. Reload it and check the remaining quantity again.",
  stock_check_required:
    "Check this source's remaining stock before moving more.",
  weight_correction_required:
    "Use Correct weight and give a reason to change measurements already in use.",
  history_preparing:
    "Change history is being prepared. Your form is kept; try again shortly.",
  history_version_exhausted:
    "This record needs attention before another change can be saved.",
  operation_conflict:
    "This save reference belongs to different details. Confirm the original result before saving new details.",
  operation_expired:
    "This save reference has expired. The original save must be checked before another save.",
  invalid_request: "Check the form fields and try again.",
  invalid_identifier: "Enter a valid username, mobile number or email address.",
  unknown_identifier: "No account exists for that yet.",
  not_found: "This record was deleted already.",
  forbidden: "You don't have permission to do this.",
  unauthorized: "Your session expired. Log in again.",
  // auth / otp
  invalid_code: "Wrong code. Try again.",
  invalid_credentials: "Wrong phone, email, or password.",
  wrong_password: "That's not your current password.",
  otp_expired: "Code expired. Request a new one.",
  otp_attempts_exhausted: "Too many wrong attempts. Request a new code.",
  otp_not_found: "No active code. Request a new one.",
  otp_not_verified: "Verify your code first, then continue.",
  otp_resend_cooldown: "Wait a moment before requesting again.",
  otp_rate_limit_hourly:
    "Too many codes requested for this account. Try later today.",
  otp_rate_limit_daily:
    "Daily code limit reached for this account. Try again tomorrow.",
  otp_budget_exhausted:
    "The service is paused for a while. Please try again later.",
  rate_limited: "Too many requests. Wait a moment and try again.",
  otp_rate_limit_ip: "Too many requests from this device. Try later.",
  otp_send_failed:
    "Couldn't send the code right now. Please try again shortly.",
  password_login_rate_limited: "Too many sign-in attempts. Try in 15 minutes.",
  password_change_rate_limited: "Too many attempts. Try again in 15 minutes.",
  user_exists:
    "An account already exists for this phone/email. Log in instead.",
  registration_closed: "New account registration is currently closed.",
  auth_not_ready: "Sign-in is not ready. Ask Super Admin to check setup.",
  totp_required: "Enter your authenticator code to continue.",
  recent_totp_required: "Confirm with your authenticator code to continue.",
  approval_required: "Super Admin approval is required for this sign-in.",
  turnstile_required: "Complete the browser security check.",
  turnstile_failed: "The browser security check expired. Please try again.",
  // qr login
  qr_code_invalid: "That code is not valid or was already used.",
  qr_code_expired: "That code has expired. Ask for a new one.",
  qr_code_mismatch: "That code doesn't match. Check the other device's screen.",
  qr_already_approved: "This code was already approved.",
  qr_rate_limited: "Too many QR attempts. Wait a moment and try again.",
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
