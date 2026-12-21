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
 * The kind of a QR sign-in request. QR sign-in is self-only: a signed-in user
 * approves their own new device.
 */
export type QrLoginPurpose = "self";

/** Approve-screen lookup: by request id (the QR URL carries it) or by full code. */
export type QrLoginInfoQuery = { id: string } | { code: string };

/**
 * Request details on the approve screen for the signed-in user's own new
 * device. Never exposes the claim secret or the full code.
 */
export type QrLoginInfo = {
  id: string | null;
  status: "pending" | "approved" | "expired" | "not_found";
  deviceLabel: string | null;
  platform: string | null;
  expiresAt: string | null;
  accountName: string | null;
};

/** Display name for a stored platform token; unknown tokens read as "App". */
export function devicePlatformLabel(platform: string): string {
  return (DEVICE_LABELS as Record<string, string>)[platform] ?? "App";
}
