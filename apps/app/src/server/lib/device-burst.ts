import type { Env } from "../env";
import { consumeFastBudget } from "./fast-budget";
import { sendPrivateGroupMessage } from "./telegram";

/**
 * Per-authenticated-device burst shield. This is an engineering default, not a
 * measured legitimate-workload limit, and it is best effort per Worker isolate.
 * It never revokes a session or device and never creates a durable quota.
 */
export const DEVICE_BURST_LIMIT = 600;
export const DEVICE_BURST_WINDOW_MS = 60_000;
export const DEVICE_BURST_ALERT_WINDOW_MS = 15 * 60_000;
const RETRY_AFTER_SECONDS = Math.ceil(DEVICE_BURST_WINDOW_MS / 1000);

export type BurstDecision =
  { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** Sign-out must stay usable while a device is throttled. */
export function isBurstExempt(method: string, path: string): boolean {
  return method.toUpperCase() === "POST" && path === "/api/auth/logout";
}

/** Counts one authenticated request for this device against the isolate window. */
export function consumeDeviceBurst(
  deviceId: string,
  now = Date.now(),
): BurstDecision {
  return consumeFastBudget(
    `burst:${deviceId}`,
    DEVICE_BURST_LIMIT,
    DEVICE_BURST_WINDOW_MS,
    now,
  )
    ? { allowed: true }
    : { allowed: false, retryAfterSeconds: RETRY_AFTER_SECONDS };
}

export type OwnerMessageSender = (
  env: Pick<Env, "TELEGRAM_GROUP_ID" | "TELEGRAM_BOT_TOKEN">,
  text: string,
) => Promise<boolean>;

/** Only a short server-generated reference is shown; no request or user content. */
export function burstAlertText(deviceId: string): string {
  const reference =
    deviceId.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "unknown";
  return [
    "Kataria Syntex traffic shield",
    `Device: ${reference}`,
    `Limit: ${DEVICE_BURST_LIMIT} signed-in requests per minute`,
    `Alert grouping: one per device per ${DEVICE_BURST_ALERT_WINDOW_MS / 60_000} minutes`,
    "This device is temporarily throttled. No session or account was changed.",
  ].join("\n");
}

/**
 * Best effort and non-blocking: the 15-minute grouping slot is claimed before
 * sending, and every failure is discarded. Call through waitUntil when present.
 */
export async function alertDeviceBurst(
  env: Env,
  deviceId: string,
  now = Date.now(),
  send: OwnerMessageSender = sendPrivateGroupMessage,
): Promise<boolean> {
  if (
    !consumeFastBudget(
      `burst-alert:${deviceId}`,
      1,
      DEVICE_BURST_ALERT_WINDOW_MS,
      now,
    )
  )
    return false;
  try {
    return await send(env, burstAlertText(deviceId));
  } catch {
    return false;
  }
}
