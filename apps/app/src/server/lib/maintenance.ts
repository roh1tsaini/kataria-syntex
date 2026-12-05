import type { Env } from "../env";
import { getDb } from "./db";
import { historyBackfillComplete } from "./history-counters";
import {
  backfillHistoryCounters,
  cleanupExpiredHistory,
} from "./history-maintenance";
import { purgeExpiredBin } from "./bin-maintenance";
import { cleanupAuthState } from "./auth-maintenance";
import { cleanupStockOperations } from "./stock-operation";
import { maintainDiagnostics } from "./diagnostics";
import { reportFailure } from "./diagnostic-alert";

/** Each run has a finite SQL budget and never combines backfill with purge. */
export async function runScheduledMaintenance(env: Env): Promise<void> {
  await maintainDiagnostics(env.DIAGNOSTICS_DB);
  try {
    const db = getDb(env);
    // Independent cleanups start together instead of queuing two round trips;
    // either failure still reaches this run's handler below.
    await Promise.all([cleanupAuthState(db), cleanupStockOperations(db)]);
    if (!(await historyBackfillComplete(db))) {
      await backfillHistoryCounters(db, 5);
      return;
    }
    if (env.HISTORY_PURGE_ENABLED !== "true") return;
    await cleanupExpiredHistory(db, 100);
    await purgeExpiredBin(db, 3);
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
