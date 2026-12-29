/**
 * Release-object serving for /releases/*: installers, APK, Android web
 * bundles and update manifests read straight out of the `threads-releases` R2
 * bucket. The URL path after /releases/ IS the object key (CI owns the
 * layout: app/desktop/…, app/android/…, app/android/bundles/…). This route
 * is public: the artifacts are not secrets, and native updaters plus
 * signed-in web downloads fetch them from these URLs without a session.
 *
 * Ranged reads are the whole point of this route. electron-updater downloads
 * in byte slices to build its blockmap diff, and R2 serves a slice through
 * `get(key, { range: { offset, length } })`. A ranged request answers 206
 * Partial Content with a Content-Range of the slice it actually returned,
 * and a range that runs past EOF is clamped to the object, never 416.
 *
 * Caching splits by key: versioned artifacts are immutable and cached for a
 * year, while the latest-* manifests keep a 60s TTL so updaters see a new
 * release within a minute of CI pushing it. Manifests are small enough that
 * revalidating them server-side saves nothing worth the extra code path, so
 * they revalidate at the cache layer (max-age + ETag) and the origin always
 * streams the bytes.
 */
import type { Env } from "../env";
import { releaseContentType } from "@kataria-syntex/shared/releases";

const MANIFEST_SUFFIX =
  /\/latest(\.json|\.yml|-linux\.yml|-linux-arm64\.yml|-mac\.yml)$/i;

function cacheControl(key: string): string {
  return MANIFEST_SUFFIX.test(key)
    ? "public, max-age=60"
    : "public, max-age=31536000, immutable";
}

function baseHeaders(key: string, size: number, etag: string): Headers {
  const headers = new Headers({
    "Content-Type": releaseContentType(key),
    "Cache-Control": cacheControl(key),
    ETag: etag,
    // Differential updaters probe this before slicing. Every response on this
    // route is a byte-range candidate, HEAD included.
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD",
  });
  // Only present on the responses that actually carry a body.
  headers.set("Content-Length", String(size));
  return headers;
}

/** One HTTP byte range, including open ends and suffixes. */
function parseRange(
  value: string | null,
  size: number,
): [number, number] | null {
  if (!value || size <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  // A suffix range (bytes=-500) is the last 500 bytes.
  if (rawStart === "") {
    const length = Number(rawEnd);
    if (!Number.isSafeInteger(length) || length <= 0) return null;
    const start = Math.max(0, size - length);
    return [start, size - 1];
  }
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return null;
  if (rawEnd === undefined || rawEnd === "") return [start, size - 1];
  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) return null;
  // The end is inclusive by HTTP contract and clamped to the object size.
  return [start, Math.min(end, size - 1)];
}

function notFound(): Response {
  return Response.json({ error: "not_found" }, { status: 404 });
}

export async function serveReleases(
  request: Request,
  env: Env,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return notFound();
  }

  const { pathname } = new URL(request.url);
  let key: string;
  try {
    key = decodeURIComponent(pathname.slice("/releases/".length));
  } catch {
    return notFound();
  }
  if (!key || key.includes("..") || key.startsWith("/")) {
    return notFound();
  }

  const asked = request.headers.get("range");

  // A plain GET needs one bucket read: the object it streams carries the same
  // size and ETag that head() would return, so asking twice only added a
  // round trip to every download.
  if (request.method === "GET" && asked === null) {
    const whole = await env.RELEASES.get(key);
    if (!whole || !("body" in whole) || whole.body === null) return notFound();
    return new Response(whole.body, {
      status: 200,
      headers: baseHeaders(key, whole.size, whole.httpEtag),
    });
  }

  // A ranged GET and every HEAD still need the whole-object size: it decides
  // 416 and fills the Content-Range denominator.
  const meta = await env.RELEASES.head(key);
  if (!meta) return notFound();

  const range = parseRange(asked, meta.size);

  // An unparsable Range is the client's mistake, so say so (416) instead of
  // quietly shipping the whole object, which trains diff downloaders to
  // expect a full body behind a range request.
  if (asked !== null && range === null) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${meta.size}` },
    });
  }

  // HEAD answers the same headers as GET with no body, so a client probing a
  // range gets the slice it asked about.
  if (request.method === "HEAD") {
    if (!range) {
      return new Response(null, {
        status: 200,
        headers: baseHeaders(key, meta.size, meta.httpEtag),
      });
    }
    const [start, end] = range;
    const headers = baseHeaders(key, end - start + 1, meta.httpEtag);
    headers.set("Content-Range", `bytes ${start}-${end}/${meta.size}`);
    return new Response(null, { status: 206, headers });
  }

  // Only a ranged GET reaches here: the plain GET answered above, so this
  // guard just narrows the type.
  if (!range) return notFound();
  const [start, end] = range;
  const length = end - start + 1;
  const slice = await env.RELEASES.get(key, {
    range: { offset: start, length },
  });
  if (!slice || !("body" in slice) || slice.body === null) return notFound();
  const headers = baseHeaders(key, length, slice.httpEtag);
  headers.set("Content-Range", `bytes ${start}-${end}/${meta.size}`);
  return new Response(slice.body, { status: 206, headers });
}
