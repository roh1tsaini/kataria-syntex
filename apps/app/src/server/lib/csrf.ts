import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";

/** Browser cookies are ambient credentials; mutations must originate from this app. */
export const protectCookieMutation = createMiddleware(async (c, next) => {
  if (
    !/^(POST|PUT|PATCH|DELETE)$/.test(c.req.method) ||
    !getCookie(c, "kc_session")
  )
    return next();
  const origin = c.req.header("origin");
  if (
    origin !== new URL(c.req.url).origin ||
    c.req.header("sec-fetch-site") === "cross-site"
  ) {
    void c.req.raw.body?.cancel().catch(() => undefined);
    return c.json({ error: "forbidden" }, 403);
  }
  await next();
});
