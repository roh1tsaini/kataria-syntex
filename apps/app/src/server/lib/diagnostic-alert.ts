import type { Env } from "../env";
import {
  diagnosticFrames,
  recordDiagnostic,
  type DiagnosticInput,
} from "./diagnostics";
import { sendPrivateGroupMessage } from "./telegram";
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
  await sendPrivateGroupMessage(
    env,
    `threads. error\nCode: ${alert.code}\nArea: ${alert.route}\nPlatform: ${alert.platform}\nBuild: ${alert.version}\nReference: ${alert.correlationId}${alert.frames.length ? `\nSource: ${alert.frames.join(", ")}` : ""}\nRepeated reports are grouped for one hour. Private reports remain available for up to 30 days.`,
  );
}

export function diagnosticRoute(path: string): DiagnosticInput["route"] {
  if (path.startsWith("/api/orders")) return "/api/orders";
  if (path.startsWith("/api/challans")) return "/api/challans";
  if (path.startsWith("/api/job-work")) return "/api/job-work";
  if (path.startsWith("/api/overview")) return "/api/overview";
  if (path.startsWith("/api/search")) return "/api/search";
  if (path.startsWith("/api/analysis")) return "/api/analysis";
  if (path.startsWith("/api/color-recipes")) return "/api/color-recipes";
  if (path.startsWith("/api/recycle-bin")) return "/api/recycle-bin";
  if (path.startsWith("/api/masters")) return "/api/masters";
  if (path.startsWith("/api/parties")) return "/api/parties";
  if (path.startsWith("/api/qualities")) return "/api/qualities";
  if (path.startsWith("/api/companies")) return "/api/companies";
  if (path.startsWith("/api/health")) return "/api/health";
  if (path.startsWith("/api/diagnostics")) return "/api/diagnostics";
  if (path.startsWith("/api/telegram")) return "/api/telegram";
  if (path.startsWith("/api/auth")) return "/auth";
  return "unknown";
}
