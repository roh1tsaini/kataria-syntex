import {
  SHARED_LINK_CODE_PATTERN,
  type SharedChallan,
} from "@kataria-syntex/shared/shared-documents";
import { z } from "zod";

/**
 * The app Worker's private RPC entrypoint (`services` in wrangler.jsonc). The
 * shape is declared here on purpose: this Worker never imports app server
 * code, database drivers or secrets.
 */
export type SharedDocumentsEntrypoint = {
  readChallan(code: string): Promise<SharedChallan | null>;
};

/** A link code is 43 characters, so 1 KB fits any future field and stays tiny. */
export const MAX_BODY_BYTES = 1024;

/**
 * Every API reply carries these. `_headers` covers static files only, so the
 * Worker sets its own: never cached, never indexed, never framed or sniffed,
 * never readable by another site, and no referrer.
 */
export const API_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

const NOT_AVAILABLE = { error: "not_available" } as const;

const bodySchema = z.object({ code: z.string() });

/** JSON answer with the headers every API reply carries. */
export function apiJson(
  body: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...API_HEADERS, ...headers },
  });
}

/**
 * One answer for every failure: unknown codes, turned-off links, malformed or
 * cross-site requests and binding errors look identical, so a code cannot be
 * tested for existence and nothing internal leaks.
 */
function notAvailable(): Response {
  return apiJson(NOT_AVAILABLE, 404);
}

/**
 * Only the viewer page on this origin may ask. Browsers send `Sec-Fetch-Site`
 * and `Origin` on every POST, so a form or script on another site is refused
 * before the body is read. A JSON content type also means another site's
 * `fetch` needs a CORS preflight, which this API never grants.
 */
function isSameOriginJson(request: Request): boolean {
  const mediaType = (request.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (mediaType !== "application/json") return false;
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  return origin === null || origin === new URL(request.url).origin;
}

/** Reads the body with a hard byte cap; the reader stops before memory grows. */
async function readBodyText(request: Request): Promise<string | null> {
  const body = request.body;
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function readCode(request: Request): Promise<string | null> {
  // A declared length that is already too large is refused before reading.
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  const text = await readBodyText(request);
  if (!text) return null;
  try {
    const parsed = bodySchema.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    return SHARED_LINK_CODE_PATTERN.test(parsed.data.code)
      ? parsed.data.code
      : null;
  } catch {
    return null;
  }
}

/**
 * POST /api/challan `{ code }` → `{ challan }` or the shared "not available"
 * answer. Nothing here logs the code or the error: the code is a bearer secret
 * for the document, and an error from the binding could quote it.
 */
export async function handleChallan(
  request: Request,
  env: { APP: SharedDocumentsEntrypoint },
): Promise<Response> {
  if (request.method !== "POST")
    return apiJson({ error: "method_not_allowed" }, 405, { Allow: "POST" });

  try {
    if (!isSameOriginJson(request)) return notAvailable();
    const code = await readCode(request);
    if (!code) return notAvailable();
    const challan = await env.APP.readChallan(code);
    return challan ? apiJson({ challan }, 200) : notAvailable();
  } catch {
    // A dropped upload or a failed service call: the same single answer.
    return notAvailable();
  }
}
