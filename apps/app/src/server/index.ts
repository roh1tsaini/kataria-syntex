import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { cors } from "hono/cors";
import { APP_PERMISSIONS_POLICY } from "../permissions-policy";
import type { Env } from "./env";
import type { AuthVariables } from "./auth/session";
import { AuthorizationError } from "./auth/permissions";
import { AuthFlowError } from "./auth/errors";
import { boundedJson } from "./lib/bounded-json";
import { protectCookieMutation } from "./lib/csrf";
import { HistoryError } from "./lib/history";
import { healthRoute } from "./routes/health";
import { authRoute } from "./routes/auth";
import { companiesRoute } from "./routes/companies";
import { partiesRoute } from "./routes/parties";
import { qualitiesRoute } from "./routes/qualities";
import { mastersRoute } from "./routes/masters";
import { rawMaterialRoute } from "./routes/raw-material";
import { jobWorkRoute } from "./routes/job-work";
import {
  colorRecipesRoute,
  operationRegisterRoute,
} from "./routes/operation-registers";
import { pvcTubesRoute } from "./routes/pvc-tubes";
import { ordersRoute } from "./routes/orders";
import { overviewRoute } from "./routes/overview";
import { searchRoute } from "./routes/search";
import { recycleBinRoute } from "./routes/recycle-bin";
import { apiError } from "./lib/api-error";
import { versionGate } from "./lib/version-gate";
import { telegramRoute } from "./routes/telegram";
import { diagnosticsRoute } from "./routes/diagnostics";
import { diagnosticRoute, reportFailure } from "./lib/diagnostic-alert";
import { consumeFastBudget } from "./lib/fast-budget";
import { validTelegramWebhookSecret } from "./auth/telegram-authority";

// The worker entry (src/server/worker.ts) routes every /api/* request here.
// Static SPA assets are served by the assets layer — this app only knows
// /api/*.
export const app = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

// Correlate failures without logging every rejected bot request or URL value.
app.use("*", async (c, next) => {
  const requestId = crypto.randomUUID();
  c.set("requestId", requestId);
  c.header("X-Request-Id", requestId);
  c.header("X-Robots-Tag", "noindex, nofollow, nosnippet");
  c.header("Permissions-Policy", APP_PERMISSIONS_POLICY);
  await next();
});
app.use(
  "*",
  secureHeaders({ xFrameOptions: "DENY", referrerPolicy: "no-referrer" }),
);
/**
 * Origins of the app's own native shells. The Capacitor Android WebView
 * serves the bundle from a fixed synthetic origin — apps/android's
 * capacitor.config.ts sets server.androidScheme "https" and Capacitor's
 * hostname default is "localhost", so the origin is https://localhost. That
 * is a first-party app shell, not a third-party site: it is fixed by our own
 * native config, so it is allowed here unconditionally (depending on a
 * deploy-time allowlist for a structural origin silently bricks the whole app
 * as "offline").
 *
 * Every request from the WebView is cross-origin to this Worker and carries
 * custom headers (X-App-Version and friends), so it needs a passing
 * preflight before it even leaves the device. CORS is not an auth boundary —
 * each route still requires a valid session — it only stops other sites'
 * pages from reading our responses, and an origin no other app can claim
 * is not one.
 */
const SHELL_ORIGINS = ["https://localhost"];

app.use(
  "*",
  cors({
    origin: (origin) => {
      if (!origin) return null;
      // An opaque "null" origin (sandboxed frame, file://) is never
      // trusted — any page can present it, so it stays out of every
      // allowlist.
      if (origin === "null") return null;
      return SHELL_ORIGINS.includes(origin) ? origin : null;
    },
    credentials: true,
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "X-App-Version",
      "X-Platform",
      "X-Device-Label",
      "X-Device-Fingerprint",
      "X-Operation-Id",
      "X-Operation-Created-At",
    ],
    maxAge: 86_400,
    exposeHeaders: [
      "X-User-Role",
      "X-Permission-Version",
      "X-Work-Role-Version",
      "X-Request-Id",
      "Retry-After",
    ],
  }),
);

// Every API response is fresh-by-contract: responses are session-scoped, and
// 426 gate bodies must never be cached by an intermediary. The assets layer
// (public/_headers) handles the static side; this pins the dynamic side.
app.use("/api/*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});
app.use("/api/*", protectCookieMutation);
app.use("/api/telegram/*", async (c, next) => {
  if (
    !validTelegramWebhookSecret(
      c.env,
      c.req.header("X-Telegram-Bot-Api-Secret-Token"),
    )
  )
    return apiError(c, "unauthorized", 401);
  await next();
});
app.use("/api/*", boundedJson);

app.route("/api", healthRoute);
app.route("/api/telegram", telegramRoute);
// Force-update gate — see lib/version-gate.ts. /api/health and the Telegram
// webhook register above it; /api/auth registers below but is exempt by path.
app.use("/api/*", versionGate);
app.route("/api/auth", authRoute);
// Business routes — every one requireAuth inside its own module.
app.route("/api/companies", companiesRoute);
app.route("/api/parties", partiesRoute);
app.route("/api/qualities", qualitiesRoute);
app.route("/api/masters", mastersRoute);
app.route("/api/raw-material", rawMaterialRoute);
app.route("/api/job-work", jobWorkRoute);
app.route("/api/orders", ordersRoute);
app.route("/api/overview", overviewRoute);
app.route("/api/packing", operationRegisterRoute("packing"));
app.route("/api/challans", operationRegisterRoute("challan"));
app.route("/api/color-recipes", colorRecipesRoute);
app.route("/api/pvc-tubes", pvcTubesRoute);
app.route("/api/search", searchRoute);
app.route("/api/recycle-bin", recycleBinRoute);
app.route("/api/diagnostics", diagnosticsRoute);

app.notFound((c) => {
  return apiError(c, "not_found", 404);
});

app.onError((err, c) => {
  if (err instanceof AuthFlowError)
    return c.json({ error: err.code }, err.status);
  if (err instanceof AuthorizationError) return apiError(c, "forbidden", 403);
  if (err instanceof HistoryError)
    return c.json({ error: err.code }, err.status);
  if (consumeFastBudget("diagnostics:console", 40, 60_000))
    console.error("unhandled_error", {
      requestId: c.get("requestId"),
      code: "internal_server_error",
    });
  const report = reportFailure(
    c.env,
    {
      code: "server_error",
      category: "server",
      platform: "server",
      route: diagnosticRoute(c.req.path),
    },
    c.get("requestId"),
    err,
  ).catch(() => undefined);
  try {
    c.executionCtx.waitUntil(report);
  } catch {
    void report;
  }
  return c.json({ error: "internal_server_error" }, 500);
});
