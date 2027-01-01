/**
 * Serves the packaged renderer: app://bundle/<path> is APP_ROOT/dist/<path>.
 * The host is ignored; only the path matters, and it may not escape dist/. A
 * path with no file behind it (a deep link, a reload on a sub-route) gets
 * index.html, the same contract as the web deployment.
 */
import { protocol } from "electron";
import { readFile } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { APP_PERMISSIONS_POLICY } from "../src/permissions-policy";
import { APP_ROOT } from "./origin";

/** The desktop shell has no camera: scanning is phone-only. The shared policy
 *  keeps `camera=(self)` for the Android WebView and phone web. */
const DESKTOP_PERMISSIONS_POLICY = APP_PERMISSIONS_POLICY.replace(
  "camera=(self)",
  "camera=()",
);

const MIME_TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

/** Files under assets/ carry a content hash, so they alone are safe to keep in
 *  memory for a reload. Past the cap a file is read from disk again. */
const CACHE_MAX_BYTES = 16 * 1024 * 1024;
const cache = new Map<string, Uint8Array<ArrayBuffer>>();
let cachedBytes = 0;

/** public/_headers never reaches this document, so the framing policy is set
 *  here too: a window that can be framed is one whose Approve button can be
 *  clicked elsewhere. Chromium caches custom schemes by URL and an update
 *  reuses the same URLs, so everything without a hash is read again. */
function respond(
  body: Uint8Array<ArrayBuffer>,
  path: string,
  immutable: boolean,
): Response {
  return new Response(body, {
    headers: {
      "Content-Type":
        MIME_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": String(body.byteLength),
      "Cache-Control": immutable
        ? "public, max-age=31536000, immutable"
        : "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "Permissions-Policy": DESKTOP_PERMISSIONS_POLICY,
    },
  });
}

/** An exact, unpooled copy, which is what Response accepts as a body. */
async function readBytes(file: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await readFile(file));
}

export function serveAppBundle(): void {
  const root = join(APP_ROOT, "dist");
  protocol.handle("app", async (request) => {
    const path =
      new URL(request.url).pathname.replace(/^\/+/, "") || "index.html";
    const file = join(root, path);
    if (!file.startsWith(root + sep))
      return new Response("forbidden", { status: 403 });
    const immutable = path.startsWith("assets/");
    const held = cache.get(file);
    if (held) return respond(held, path, immutable);
    const body = await readBytes(file).catch(() => null);
    if (body) {
      if (immutable && cachedBytes + body.byteLength <= CACHE_MAX_BYTES) {
        cache.set(file, body);
        cachedBytes += body.byteLength;
      }
      return respond(body, path, immutable);
    }
    // A missing script must fail as missing, never arrive as a page.
    if (immutable) return new Response(null, { status: 404 });
    return respond(
      await readBytes(join(root, "index.html")),
      "index.html",
      false,
    );
  });
}
