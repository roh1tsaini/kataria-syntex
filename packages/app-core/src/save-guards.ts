/**
 * Package-internal guards shared by the save controllers.
 *
 * Each controller validates a request the same way before it sends it, so one
 * copy of that validation keeps every controller accepting the same bodies.
 * This module is not a package subpath on purpose: it is not public API.
 */

/** The identity and company a save belongs to. */
export type SaveContextFields = {
  userId: string;
  companyId: string;
  /** Bumped by the API whenever a user's access must be revalidated. */
  authVersion: number;
};

/** A required text field: present, within its limit, and not only spaces. */
export function hasText(value: string, maxLength: number): boolean {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim().length > 0
  );
}

/**
 * Narrow a stored or passed context to the fields a save stamps on its
 * request. Anything off shape becomes null, so the controller can report
 * `invalid_context` instead of sending a half-built request.
 */
export function normalizeSaveContext(
  value: SaveContextFields | null,
): SaveContextFields | null {
  if (!value || typeof value !== "object") return null;
  if (
    !hasText(value.userId, 64) ||
    !hasText(value.companyId, 64) ||
    !Number.isSafeInteger(value.authVersion) ||
    value.authVersion < 1 ||
    value.authVersion > 2_147_483_647
  )
    return null;
  return {
    userId: value.userId,
    companyId: value.companyId,
    authVersion: value.authVersion,
  };
}
