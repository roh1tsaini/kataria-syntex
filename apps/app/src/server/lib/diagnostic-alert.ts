import { diagnosticAlertMessage } from "../auth/telegram-messages";
import type { Env } from "../env";
import {
  DIAGNOSTIC_ROUTES,
  diagnosticFrames,
  recordDiagnostic,
  type DiagnosticInput,
} from "./diagnostics";
import { sendGroupMessage } from "./telegram";
import { consumeFastBudget } from "./fast-budget";

/** Optional reporting. Call through waitUntil; a report must never become part of a stock transaction. */
export async function reportFailure(
  env: Env,
  input: DiagnosticInput,
  requestId?: string,
  error?: unknown,
): Promise<void> {
  if (
    !env.DIAGNOSTICS_DB ||
    !consumeFastBudget("diagnostics:server", 60, 60_000)
  )
    return;
  try {
    const result = await recordDiagnostic(
      env.DIAGNOSTICS_DB,
      input,
      Date.now(),
      { correlationId: requestId, frames: diagnosticFrames(error) },
    );
    if (result.alert) await sendDiagnosticAlert(env, result.alert);
  } catch {
    /* Reporting has no effect on the operation being reported. */
  }
}

export async function sendDiagnosticAlert(
  env: Env,
  alert: {
    code: string;
    route: string;
    platform: string;
    version: string;
    correlationId: string;
    frames: string[];
  },
): Promise<void> {
  await sendGroupMessage(env, diagnosticAlertMessage(alert));
}

/** The area a request was for. Nothing else of its address is kept. */
export function diagnosticRoute(path: string): DiagnosticInput["route"] {
  const area = /^\/api\/[a-z-]+/.exec(path)?.[0];
  if (area === "/api/auth") return "/auth";
  return DIAGNOSTIC_ROUTES.find((route) => route === area) ?? "unknown";
}
