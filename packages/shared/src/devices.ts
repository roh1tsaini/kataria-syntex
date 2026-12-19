/**
 * Plain names for the three shells. One vocabulary for the client's
 * X-Device-Label header, the server's fallback when a shell sends no label,
 * and the devices list UI, so the label stored on a device row and the label
 * rendered next to it can never drift.
 */

export const DEVICE_LABELS = {
  web: "Web browser",
  android: "Android app",
  desktop: "Desktop app",
} as const;

/**
 * The kind of a QR sign-in request, assigned by the server, never supplied by
 * the client: "owner" and "self" are the approver's own sign-in, "staff" is a
 * staff member's named request the configured owner approves, and
 * "owner_proof" is an owner step-up proof code request.
 */
export type QrLoginPurpose = "owner" | "self" | "staff" | "owner_proof";

/** Approve-screen lookup: by request id (the QR URL carries it) or by full code. */
export type QrLoginInfoQuery = { id: string } | { code: string };

/**
 * Request details on the approve screen: shown to the signed-in user for
 * their own new device, and to the configured owner for a staff member's
 * named request. Never exposes the claim secret or the full code.
 */
export type QrLoginInfo = {
  status: "pending" | "approved" | "expired" | "not_found";
  targetName: string | null;
  deviceLabel: string | null;
  purpose?: QrLoginPurpose;
  requestedName?: string | null;
  identifier?: string | null;
};

/** Display name for a stored platform token; unknown tokens read as "App". */
export function devicePlatformLabel(platform: string): string {
  return (DEVICE_LABELS as Record<string, string>)[platform] ?? "App";
}
