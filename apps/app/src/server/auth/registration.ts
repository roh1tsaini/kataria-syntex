import { eq } from "drizzle-orm";
import { appSettings } from "../db/schema";
import type { Db } from "../lib/db";

const REGISTRATION_SETTING_KEY = "public_registrations";

/**
 * Public signups are opt-in: the setting row must exist and read "on". A
 * missing row blocks signup rather than opening it, so a fresh database or a
 * lost settings row can never quietly leave the door open to the world. The
 * owner turns registration on once with the bot's /registrations_on.
 */
export async function registrationsEnabled(
  database: Db,
  lock = false,
): Promise<boolean> {
  const query = database
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, REGISTRATION_SETTING_KEY))
    .limit(1);
  // TiDB supports FOR UPDATE, not shared locks. Hold the switch until signup commits.
  const rows = await (lock ? query.for("update") : query);
  return rows[0]?.value === "on";
}

export async function saveRegistrationsEnabled(
  database: Db,
  enabled: boolean,
): Promise<void> {
  await database
    .insert(appSettings)
    .values({
      key: REGISTRATION_SETTING_KEY,
      value: enabled ? "on" : "off",
      updatedAt: new Date().toISOString(),
    })
    .onDuplicateKeyUpdate({
      set: {
        value: enabled ? "on" : "off",
        updatedAt: new Date().toISOString(),
      },
    });
}
