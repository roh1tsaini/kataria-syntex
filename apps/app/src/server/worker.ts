import type { ExportedHandler } from "@cloudflare/workers-types";
import { WorkerEntrypoint } from "cloudflare:workers";
import type { SharedChallan } from "@kataria-syntex/shared";
import type { Env } from "./env";
import { app } from "./index";
import { serveReleases } from "./lib/releases";
import { runScheduledMaintenance } from "./lib/maintenance";
import { getDb } from "./lib/db";
import { readColourtexCatalog } from "./modules/colourtex-scraper";
import { upsertDyeCatalog } from "./modules/dye-catalog";
import { readSharedChallan } from "./modules/shared-documents";

/**
 * Private entrypoint for the document Worker's service binding
 * (`{ service: "app", entrypoint: "SharedDocuments" }`); it is never routable
 * from the internet. One challan, or null for every kind of "not available".
 * Link codes stay out of logs — nothing here reports the argument or the result.
 */
export class SharedDocuments extends WorkerEntrypoint<Env> {
  async readChallan(code: string): Promise<SharedChallan | null> {
    if (typeof code !== "string") return null;
    return readSharedChallan(getDb(this.env), code);
  }
}

// Worker entry: every /api/* request hits the Hono app — unknown API paths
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

export default {
  scheduled: (controller, env, ctx) => {
    if (controller.cron === "17 20 * * *") {
      ctx.waitUntil(
        readColourtexCatalog()
          .then((entries) =>
            upsertDyeCatalog(
              getDb(env),
              entries,
              new Date(controller.scheduledTime).toISOString(),
            ),
          )
          .catch(() => {
            console.error("dye_catalog_refresh_failed");
          }),
      );
      return;
    }
    ctx.waitUntil(runScheduledMaintenance(env));
  },
  fetch: (request, env, ctx): FetchResult => {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api")) {
      return app.fetch(request as unknown as Request, env, {
        waitUntil: (promise) => ctx.waitUntil(promise),
        passThroughOnException: () => ctx.passThroughOnException(),
        props: {},
      }) as unknown as FetchResult;
    }
    if (pathname.startsWith("/releases/")) {
      return serveReleases(
        request as unknown as Request,
        env,
      ) as unknown as FetchResult;
    }
    return env.ASSETS.fetch(
      request as unknown as Parameters<Fetcher["fetch"]>[0],
    ) as unknown as FetchResult;
  },
} satisfies ExportedHandler<Env>;
