import { Hono } from "hono";
import { authLoginRoute } from "./auth-login";
import { authStaffRoute } from "./auth-staff";
import { authPublicRoute } from "./auth-public";
import { authSessionRoute } from "./auth-session";
import { authQrRoute } from "./auth-qr";
import { authWorkRolesRoute } from "./auth-work-roles";
import { authTelegramAdminsRoute } from "./auth-telegram-admins";
import type { AuthEnv } from "./auth-shared";
import { consumeFastBudget } from "../lib/fast-budget";
import { clientIp } from "./auth-shared";
import { apiError } from "../lib/api-error";

export const authRoute = new Hono<AuthEnv>()
  .use("*", async (c, next) => {
    if (!consumeFastBudget(`auth:${clientIp(c)}`, 180, 60_000)) {
      c.header("Retry-After", "10");
      return apiError(c, "rate_limited", 429);
    }
    await next();
  })
  .route("/", authPublicRoute)
  .route("/", authLoginRoute)
  .route("/", authStaffRoute)
  .route("/", authSessionRoute)
  .route("/", authQrRoute)
  .route("/", authWorkRolesRoute)
  .route("/", authTelegramAdminsRoute);
