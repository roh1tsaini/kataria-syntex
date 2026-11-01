import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { summaries } from "./schema";
import { maintainStatus, publishSummary, recordChecks } from "./collector";
import { MAX_SUMMARY_BYTES, parseSummary, SLOT } from "./summary";
export { components, SLOT, type Component, type Summary } from "./summary";
export interface Env {
  DIAGNOSTICS_DB: D1Database;
  ASSETS: Fetcher;
  APP_ORIGIN: string;
  WEBSITE_ORIGIN: string;
  STATUS_PROBE_TOKEN: string;
}
export type ProbeFetch = (input: URL, init: RequestInit) => Promise<Response>;

export async function probe(
  origin: string,
  readiness: boolean,
  token: string,
  fetcher: ProbeFetch = fetch,
  now = Date.now(),
): Promise<boolean> {
  try {
    const base = new URL(origin);
    if (
      base.protocol !== "https:" ||
      base.username ||
      base.password ||
      base.pathname !== "/" ||
      base.search ||
      base.hash ||
      (readiness && !token)
    )
      return false;
    const response = await fetcher(
      new URL(readiness ? "/api/health/ready" : "/", base),
      {
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        headers: readiness ? { Authorization: `Bearer ${token}` } : {},
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    if (!readiness) {
      await response.body?.cancel();
      return true;
    }
    const reader = response.body?.getReader();
    if (!reader) return false;
    let size = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 2048) {
        await reader.cancel();
        return false;
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return (
      typeof value === "object" &&
      value !== null &&
      "ready" in value &&
      value.ready === true &&
      "checkedAt" in value &&
      typeof value.checkedAt === "string" &&
      Number.isFinite(Date.parse(value.checkedAt)) &&
      now - Date.parse(value.checkedAt) <= 2 * SLOT &&
      Date.parse(value.checkedAt) <= now + 60_000
    );
  } catch {
    return false;
  }
}

export async function collect(
  env: Env,
  now: number,
  fetcher: ProbeFetch = fetch,
): Promise<void> {
  const results = await Promise.all([
    probe(env.APP_ORIGIN, false, env.STATUS_PROBE_TOKEN, fetcher, now),
    probe(env.APP_ORIGIN, true, env.STATUS_PROBE_TOKEN, fetcher, now),
    probe(env.WEBSITE_ORIGIN, false, env.STATUS_PROBE_TOKEN, fetcher, now),
    probe(env.WEBSITE_ORIGIN, true, env.STATUS_PROBE_TOKEN, fetcher, now),
  ]);
  await recordChecks(env.DIAGNOSTICS_DB, now, results);
  await maintainStatus(env.DIAGNOSTICS_DB, now);
  await publishSummary(env.DIAGNOSTICS_DB);
}

function unavailable() {
  return Response.json(
    { error: "status_unavailable" },
    {
      status: 503,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

export async function statusResponse(
  env: Pick<Env, "DIAGNOSTICS_DB">,
  now = Date.now(),
): Promise<Response> {
  try {
    const row = (
      await drizzle(env.DIAGNOSTICS_DB)
        .select()
        .from(summaries)
        .where(eq(summaries.id, 1))
        .limit(1)
    )[0];
    if (
      !row ||
      new TextEncoder().encode(row.payload).length > MAX_SUMMARY_BYTES
    )
      return unavailable();
    const parsed: unknown = JSON.parse(row.payload);
    const summary = parseSummary(parsed, now);
    if (!summary || Date.parse(summary.generatedAt) !== row.generatedAt)
      return unavailable();
    return Response.json(summary, {
      headers: {
        "Cache-Control": "public, max-age=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return unavailable();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path !== "/api/status") {
      if (path === "/api" || path.startsWith("/api/"))
        return Response.json(
          { error: "not_found" },
          { status: 404, headers: { "Cache-Control": "no-store" } },
        );
      return env.ASSETS.fetch(request);
    }
    if (request.method !== "GET" && request.method !== "HEAD")
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" },
      });
    let cache: Cache | undefined;
    try {
      if (typeof caches !== "undefined")
        cache = await caches.open("kataria-status-v1");
    } catch {
      /* Cache failures must not hide a valid database snapshot. */
    }
    const key = new Request(new URL("/api/status", request.url));
    let response: Response | undefined;
    try {
      response = await cache?.match(key);
    } catch {
      /* Cache failure falls back to the bounded database read. */
    }
    if (!response) {
      response = await statusResponse(env);
      if (response.ok) {
        try {
          await cache?.put(key, response.clone());
        } catch {
          /* Status delivery does not depend on cache writes. */
        }
      }
    }
    return request.method === "HEAD"
      ? new Response(null, {
          status: response.status,
          headers: response.headers,
        })
      : response;
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    // A delayed cron observes the current service; it must not backdate checks.
    await collect(env, Date.now());
  },
};
