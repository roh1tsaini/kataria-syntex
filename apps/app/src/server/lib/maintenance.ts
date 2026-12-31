import type { Env } from "../env";
import { getDb } from "./db";
import { cleanupAuthState } from "./auth-maintenance";
import { cleanupStockOperations } from "./stock-operation";
import { purgeExpiredHistory } from "../modules/history";
import { maintainDiagnostics } from "./diagnostics";
import { purgeRecycleBin } from "./recycle-maintenance";
import { reportFailure } from "./diagnostic-alert";

/** Each run has a finite SQL budget. */
export async function runScheduledMaintenance(env: Env): Promise<void> {
  await maintainDiagnostics(env.DIAGNOSTICS_DB);
  try {
    const db = getDb(env);
    // Independent cleanups start together instead of queuing two round trips;
    // either failure still reaches this run's handler below.
    await Promise.all([
      cleanupAuthState(db),
      cleanupStockOperations(db),
      purgeExpiredHistory(db),
      purgeRecycleBin(db),
    ]);
  } catch (error) {
    // The scheduler cannot expose database values or affect a business request.
    console.error("scheduled_maintenance_failed");
    await reportFailure(
      env,
      {
        code: "database_error",
        category: "database",
        platform: "server",
        route: "unknown",
      },
      undefined,
      error,
    );
  }
}
