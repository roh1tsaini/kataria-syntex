/**
 * Static Dev mode server for the Playwright UI suite.
 *
 * `vite --mode dev-mode` serves the app as about 250 unbundled ES modules
 * (16.5 MB per page load), and building that module graph is the largest cost
 * in every UI journey. This server builds the identical Dev mode bundle once
 * into `dist-test/` and serves those bytes instead: one document, a handful of
 * content-hashed chunks and the assets they name. `vite.config.ts` only allows
 * that build with `KC_UI_TEST=1`, and it writes `dist-test/`, so the
 * production `dist/` the Worker deploys is never touched.
 *
 * Behaviour stays the same. `/api/*` is answered from `createSampleApi()`, the
 * same seeded local API `devPlugin()` runs inside the dev server, for any
 * request that bypasses the Playwright route fulfilling the API in-process.
 * Client routes fall back to `index.html` the way the Worker's
 * `not_found_handling: "single-page-application"` does, and a missing `.js` or
 * `.css` still answers 404 so a broken chunk never looks like a page.
 */
import { statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { createSampleApi } from "../fixtures/sample-api";

/** Playwright's `baseURL` port. The config validates the same value. */
const DEFAULT_PORT = 1422;
const APP_ROOT = resolve(import.meta.dirname, "../..");
const DIST_ROOT = join(APP_ROOT, "dist-test");
const INDEX_FILE = join(DIST_ROOT, "index.html");
/** Repo-root Vite, the same binary the package scripts run. */
const VITE_BIN = resolve(APP_ROOT, "../../node_modules/vite/bin/vite.js");
/** Matches the Dev mode plugin's request body limit. */
const MAX_API_BODY = 65_536;
/** Content-hashed bundles under /assets/ never change for a given URL. */
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
const REVALIDATE_CACHE = "no-cache";
/**
 * Extensions the build emits as code. A missing `.js` or `.css` is a real 404,
 * so a chunk from an older build never renders the app document where the
 * browser expected a module. `.ts` is here for the same reason: the UI-test
 * build emits JavaScript under a `.ts` name, and a missing fixture module must
 * answer 404 rather than `index.html` with a `text/html` MIME type.
 */
const CODE_EXTENSIONS = new Set([".css", ".js", ".map", ".mjs", ".ts"]);

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  // `tests/ui/toasts.spec.ts` imports its fixture module by its repo URL, so
  // the UI-test build emits JavaScript under the `.ts` name it uses.
  ".ts": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** The listening port, validated so a typo fails here instead of in Playwright. */
function readPort(): number {
  const raw = process.env.KC_UI_TEST_PORT ?? String(DEFAULT_PORT);
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`KC_UI_TEST_PORT must be a TCP port, received "${raw}".`);
  }
  return port;
}

/** The file at `path`, or null when nothing is there (or it is a directory). */
function fileAt(path: string): string | null {
  try {
    return statSync(path).isFile() ? path : null;
  } catch {
    return null;
  }
}

/**
 * Builds `dist-test/` before serving. The build runs in `apps/app` with
 * `KC_UI_TEST=1`, which is what lets a Dev mode build exist at all. Output and
 * exit code are inherited: a failing build ends the run instead of starting
 * a server that serves nothing.
 */
function buildTestBundle(): void {
  const build = Bun.spawnSync({
    cmd: [
      process.execPath,
      "--no-env-file",
      VITE_BIN,
      "build",
      "--mode",
      "dev-mode",
    ],
    cwd: APP_ROOT,
    env: { ...process.env, KC_UI_TEST: "1" },
    stdout: "inherit",
    stderr: "inherit",
  });
  if (build.exitCode !== 0) {
    throw new Error(
      `The Dev mode bundle build failed (exit code ${build.exitCode}).`,
    );
  }
}

function contentType(path: string): string {
  return (
    CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream"
  );
}

function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": REVALIDATE_CACHE,
    },
  });
}

/** A file from disk with the cache policy its URL earns. */
function fileResponse(file: string, requested: string): Response {
  const hashed = requested.startsWith("/assets/");
  return new Response(Bun.file(file), {
    headers: {
      "Content-Type": contentType(file),
      "Cache-Control": hashed ? IMMUTABLE_CACHE : REVALIDATE_CACHE,
    },
  });
}

/**
 * Resolves a request path inside `dist-test/`. The resolved path must stay
 * under the output folder, so `..` segments can never read a file outside it.
 */
function staticResponse(pathname: string): Response {
  const requested = pathname.endsWith("/") ? `${pathname}index.html` : pathname;
  const target = resolve(DIST_ROOT, `.${requested}`);
  if (target !== DIST_ROOT && !target.startsWith(`${DIST_ROOT}${sep}`)) {
    return notFound();
  }
  const file = fileAt(target);
  if (file) return fileResponse(file, requested);
  // A missing chunk or stylesheet is a real 404. Everything else is a client
  // route the Worker's `not_found_handling: "single-page-application"` answers
  // with `index.html`, and the test dev server does the same: `/challans`,
  // `/orders`, `/masters`, and the update check's
  // `/releases/app/android/latest.json`, which reads the app document there.
  if (requested.startsWith("/assets/")) return notFound();
  if (CODE_EXTENSIONS.has(extname(requested).toLowerCase())) return notFound();
  return fileResponse(INDEX_FILE, "/index.html");
}

/** The seeded local API, shared by every request this process answers. */
const api = createSampleApi();

/**
 * Answers `/api/*` exactly as `devPlugin()` does: JSON in, JSON out, cookie
 * and operation headers forwarded, `no-store` on every response.
 */
async function apiResponse(request: Request, path: string): Promise<Response> {
  const body = await request.text();
  if (Buffer.byteLength(body) > MAX_API_BODY) {
    return Response.json({ error: "invalid_request" }, { status: 413 });
  }
  const headers = new Headers({ "Content-Type": "application/json" });
  const cookie = request.headers.get("cookie");
  if (cookie) headers.set("Cookie", cookie);
  const operationId = request.headers.get("x-operation-id");
  if (operationId) headers.set("X-Operation-Id", operationId);
  const operationCreatedAt = request.headers.get("x-operation-created-at");
  if (operationCreatedAt)
    headers.set("X-Operation-Created-At", operationCreatedAt);

  const result = await api.request(`http://test.local${path}`, {
    method: request.method,
    headers,
    body: body || undefined,
  });
  const responseHeaders = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  const authVersion = result.headers.get("X-Auth-Version");
  if (authVersion) responseHeaders.set("X-Auth-Version", authVersion);
  for (const value of result.headers.getSetCookie()) {
    responseHeaders.append("Set-Cookie", value);
  }
  // A 204 (any delete) carries no body at all.
  const text = await result.text();
  return new Response(text === "" ? null : text, {
    status: result.status,
    headers: responseHeaders,
  });
}

async function handleRequest(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return notFound();
    }
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return await apiResponse(request, `${pathname}${url.search}`);
    }
    // Static files answer reads only, like the assets layer in production.
    if (request.method !== "GET" && request.method !== "HEAD") {
      return notFound();
    }
    return staticResponse(pathname);
  } catch (error) {
    console.error("UI test static Dev mode server failed", error);
    return new Response(JSON.stringify({ error: "internal_server_error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}

const port = readPort();
const reuseBundle =
  process.env.KC_UI_TEST_SKIP_BUILD === "1" && fileAt(INDEX_FILE) !== null;
if (!reuseBundle) buildTestBundle();

// `development: false` keeps Bun's error page and per-request logging out of
// the run: a failure should surface as the browser error the test reports.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  development: false,
  fetch: handleRequest,
});

/** Playwright stops the server with SIGTERM; a Ctrl+C run uses SIGINT. */
function shutdown(): void {
  server.stop(true);
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

console.log(
  `UI test static Dev mode server listening on http://127.0.0.1:${port}`,
);
