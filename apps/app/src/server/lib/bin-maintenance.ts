import type { Database } from "./db";

/** Scheduled, finite work only. Audit expiry is handled by history maintenance. */
export async function purgeExpiredBin(
  _db: Database,
  _requested = 3,
  _now = new Date(),
): Promise<number> {
  return 0;
}
