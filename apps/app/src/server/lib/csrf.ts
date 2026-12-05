import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";

/**
 * Origin of an absolute request URL without building a `URL`: everything before
 * the path. Browsers send a lowercased Origin and a Worker URL never carries a
 * default port, so this matches `new URL(...).origin`; any difference denies the
 * mutation instead of allowing it.
 */
function requestOrigin(url: string): string {
  const scheme = url.indexOf("://");
  const hostStart = scheme < 0 ? 0 : scheme + 3;
  const slash = url.indexOf("/", hostStart);
  return slash < 0 ? url : url.slice(0, slash);
}

/** Browser cookies are ambient credentials; mutations must originate from this app. */
export const protectCookieMutation = createMiddleware(async (c, next) => {
  if (
    !/^(POST|PUT|PATCH|DELETE)$/.test(c.req.method) ||
    !getCookie(c, "kc_session")
  )
    return next();
  const origin = c.req.header("origin");
  if (
    origin !== requestOrigin(c.req.url) ||
    c.req.header("sec-fetch-site") === "cross-site"
  ) {
    void c.req.raw.body?.cancel().catch(() => undefined);
    return c.json({ error: "forbidden" }, 403);
  }
  await next();
});
