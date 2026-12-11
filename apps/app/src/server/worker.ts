import type { ExportedHandler } from "@cloudflare/workers-types";
import { WorkerEntrypoint } from "cloudflare:workers";
import type { SharedChallan } from "@kataria-syntex/shared/shared-documents";
import type { Env } from "./env";
import { app } from "./index";
import { getDb } from "./lib/db";
import { readSharedChallan } from "./modules/shared-documents";

/**
 * Private entrypoint for the document Worker's service binding
 * (`{ service: "app", entrypoint: "SharedDocuments" }`); it is never routable
 * from the internet. One challan, or null for every kind of "not available".
 * Link codes stay out of logs: nothing here reports the argument or the result.
 */
export class SharedDocuments extends WorkerEntrypoint<Env> {
  async readChallan(code: string): Promise<SharedChallan | null> {
    if (typeof code !== "string") return null;
    return readSharedChallan(getDb(this.env), code);
  }
}

// Worker entry: every /api/* request hits the Hono app, so unknown API paths
// answer JSON not_found from the app itself, never the SPA. /releases/*
// streams objects out of the R2 release bucket (public, cache-split by key).
// Everything else falls through to the static assets layer, whose
// not_found_handling serves the SPA's index.html (deep links, app routes).
//
// The double-casts bridge two Request/Response typings that coexist in this
// tsconfig: lib.dom (shared with the client bundle) and workers-types (this
// runtime). At runtime the Workers globals are the only ones that exist.
type FetchHandler = NonNullable<ExportedHandler<Env>["fetch"]>;
type FetchResult = ReturnType<FetchHandler>;

/**
 * The path prefix decides where a request goes, and this runs before every
 * asset hit: slice the path out of the URL instead of building a `URL`. Dot
 * segments are the only case where slicing and WHATWG normalisation differ, so
 * those rare paths fall back to the full parser and keep their old routing.
 */
function requestPath(url: string): string {
  const hostStart = url.indexOf("://");
  const slash = url.indexOf("/", hostStart < 0 ? 0 : hostStart + 3);
  if (slash < 0) return "/";
  const query = url.indexOf("?", slash);
  const hash = url.indexOf("#", slash);
  const end = query < 0 ? hash : hash < 0 ? query : Math.min(query, hash);
  const path = end < 0 ? url.slice(slash) : url.slice(slash, end);
  return path.includes("/.") ? new URL(url).pathname : path;
}

/**
 * The cron and release modules stay off the graph of an `/api/*` request: their
 * single use site imports them, so a new isolate that only answers API calls
 * never evaluates them.
 */
export default {
  scheduled: (controller, env, ctx) => {
    if (controller.cron === "17 20 * * *") {
      ctx.waitUntil(
        (async () => {
          const [{ readColourtexCatalog }, { upsertDyeCatalog }] =
            await Promise.all([
              import("./modules/colourtex-scraper"),
              import("./modules/dye-catalog"),
            ]);
          const entries = await readColourtexCatalog();
          await upsertDyeCatalog(
            getDb(env),
            entries,
            new Date(controller.scheduledTime).toISOString(),
          );
        })().catch(() => {
          console.error("dye_catalog_refresh_failed");
        }),
      );
      return;
    }
    ctx.waitUntil(
      import("./lib/maintenance").then(({ runScheduledMaintenance }) =>
        runScheduledMaintenance(env),
      ),
    );
  },
  fetch: (request, env, ctx): FetchResult => {
    const pathname = requestPath(request.url);
    if (pathname.startsWith("/api")) {
      return app.fetch(request as unknown as Request, env, {
        waitUntil: (promise) => ctx.waitUntil(promise),
        passThroughOnException: () => ctx.passThroughOnException(),
        props: {},
      }) as unknown as FetchResult;
    }
    if (pathname.startsWith("/releases/")) {
      return import("./lib/releases").then(
        ({ serveReleases }) =>
          serveReleases(
            request as unknown as Request,
            env,
          ) as unknown as FetchResult,
      );
    }
    return env.ASSETS.fetch(
      request as unknown as Parameters<Fetcher["fetch"]>[0],
    ) as unknown as FetchResult;
  },
} satisfies ExportedHandler<Env>;
