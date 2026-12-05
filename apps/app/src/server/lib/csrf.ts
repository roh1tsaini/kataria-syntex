import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";

/**
 * Origin of an absolute request URL without building a `URL`: everything before
 * the path, with the host lowercased the way `new URL(...).origin` lowercases
 * it, so a mixed-case `Host` header still matches a browser's lowercased
 * `Origin`. A Worker URL never carries a default port, and any remaining
 * difference denies the mutation instead of allowing it.
 */
export function requestOrigin(url: string): string {
  const scheme = url.indexOf("://");
  const hostStart = scheme < 0 ? 0 : scheme + 3;
  const slash = url.indexOf("/", hostStart);
  const origin = slash < 0 ? url : url.slice(0, slash);
  return origin.slice(0, hostStart) + origin.slice(hostStart).toLowerCase();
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
