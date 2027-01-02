import type { ChallanNumberHolder } from "@kataria-syntex/shared/challan-core";
import type { ApiCode } from "@kataria-syntex/shared/errors";
import { fmtDay } from "@kataria-syntex/shared/format";
import { ApiError } from "./api";

/** Codes this layer generates itself, never emitted by the server. */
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
  order_revision_conflict:
    "This order changed. Reload it before saving your changes.",
  invalid_order_transition:
    "This order cannot move to that status. Reload it and check each line's status.",
  operation_number_unavailable:
    "This challan has run out of numbers. Set a new prefix and next number in Settings.",
  operation_revision_changed:
    "This entry changed. Reopen it before saving your changes.",
  challan_type_fixed: "A saved challan keeps its challan type.",
  challan_type_missing:
    "This challan was deleted or is not set up yet. Check it in Settings, then save again.",
  challan_type_taken: "Another challan already has this name.",
  challan_type_ready: "Someone else has just set this challan up.",
  challan_draft_empty: "Nothing to save yet.",
  challan_number_used:
    "Saved challans already use these numbers. Start from a higher number or change the prefix.",
  challan_number_taken: "That challan number is already used. Enter another.",
  order_number_used:
    "Orders already use these numbers. Start from a higher number or change the prefix.",
  operation_conflict:
    "This entry was already saved with different details. Check the saved entry before saving again.",
  operation_expired:
    "The earlier save can no longer be confirmed. Check the saved entry before saving again.",
  lot_number_taken:
    "That lot number is already used by another job work lot. Enter a different number or leave it blank.",
  lot_in_use:
    "This lot already has returns, re-dyeing or a delivery linked to it, so it cannot be removed or reduced below what came back.",
  rejects_changed:
    "Available rejected cones changed. Reload the rejects list and try again.",
  master_name_taken:
    "This name already exists in the master lists. Open that record or use another name.",
  color_recipe_taken:
    "A recipe already uses this denier and color. Open it or choose another color.",
  color_recipe_master_binned:
    "Restore the denier or color from the Recycle bin first, then restore this recipe.",
  last_company_delete:
    "Keep at least one active firm. Add another firm before deleting this one.",
  invalid_request: "Check the form fields and try again.",
  invalid_identifier: "Enter a valid mobile number or email address.",
  not_found:
    "This record could not be found. Refresh the list; it may have been deleted.",
  forbidden: "You do not have access to do this. Ask an admin if you need it.",
  unauthorized: "Your session expired. Sign in again.",
  ai_connections_off:
    "AI connections are switched off. An admin can switch them on in Settings.",
  // printing on another PC
  print_station_offline: "That PC is no longer online. Choose another one.",
  print_printer_changed:
    "That printer changed or was removed on the PC. Choose again.",
  print_unavailable: "Printing on another PC is not available right now.",
  // auth / otp
  invalid_code: "That code was not accepted. Check it and try again.",
  rate_limited: "Too many attempts. Wait a moment and try again.",
  auth_not_ready: "Sign-in is not ready. Try again shortly.",
  turnstile_required: "Complete the browser security check.",
  turnstile_failed: "The browser security check expired. Try again.",
  // users
  user_identifier_taken: "Another user already has this phone number or email.",
  user_blocked: "Unblock this person first.",
  last_admin:
    "At least one active admin is needed. Add or unblock another admin first.",
  // qr login
  qr_code_invalid: "That code is not valid or was already used.",
  qr_code_expired: "That code has expired. Request a new one.",
  qr_code_mismatch: "That code doesn't match. Check the other device's screen.",
  qr_already_approved:
    "This code was already approved. Check the other device; it may be signed in now.",
  qr_rate_limited: "Too many attempts. Wait a moment and try again.",
  internal_server_error: SERVER_FAULT_MESSAGE,
  // updates: the blocking update gate handles this code; the entry only
  // satisfies the exhaustive Record for toasts that never special-case it.
  update_required: "This version is no longer supported. Update the app.",
} satisfies Record<ApiCode, string>;

/**
 * Drift check: every server code has a message and every message maps to a
 * live code: adding a code on either side without the other fails
 * typecheck. Codes with no server emitter are deleted here and in ApiCode,
 * never kept just in case.
 */
const MESSAGES = { ...CLIENT_MESSAGES, ...SERVER_MESSAGES } satisfies Record<
  ApiCode | ClientCode,
  string
>;

/** The challan a refused number belongs to, from the error's own body. */
export function challanNumberHolder(err: unknown): ChallanNumberHolder | null {
  if (!(err instanceof ApiError) || err.code !== "challan_number_taken")
    return null;
  const body = err.body;
  if (body === null || typeof body !== "object" || !("holder" in body))
    return null;
  const holder = body.holder;
  if (
    holder === null ||
    typeof holder !== "object" ||
    !("challanNo" in holder && typeof holder.challanNo === "string") ||
    !("name" in holder && typeof holder.name === "string") ||
    !("date" in holder && typeof holder.date === "string") ||
    !("deleted" in holder && typeof holder.deleted === "boolean")
  )
    return null;
  const { challanNo, name, date, deleted } = holder;
  return { challanNo, name, date, deleted };
}

/** A refused number as one heading and the line that says who has it. */
export function challanNumberTaken(holder: ChallanNumberHolder): {
  title: string;
  description: string;
} {
  const who = [holder.name, fmtDay(holder.date)].filter(Boolean).join(", ");
  return {
    title: `${holder.challanNo} is already used`,
    description: holder.deleted
      ? `${who}. It is in the Recycle bin and still holds the number.`
      : `${who}.`,
  };
}

export function friendlyError(
  err: unknown,
  fallback = "Something went wrong. Try again.",
): string {
  const holder = challanNumberHolder(err);
  if (holder) {
    const { title, description } = challanNumberTaken(holder);
    return `${title}: ${description}`;
  }
  if (err instanceof ApiError) {
    const key = err.code as keyof typeof MESSAGES;
    return MESSAGES[key] ?? fallback;
  }
  // Offline and proxy failures never reach the server, so say so directly.
  if (err instanceof TypeError) return MESSAGES.network_error;
  return fallback;
}
