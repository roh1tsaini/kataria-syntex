import {
  apiJson,
  handleChallan,
  type SharedDocumentsEntrypoint,
} from "./server/challan";

export type Bindings = {
  /** Private service binding to the app Worker's `SharedDocuments` entrypoint. */
  APP: SharedDocumentsEntrypoint;
  ASSETS: Fetcher;
};

/**
 * `/api/*` runs here first (wrangler.jsonc `run_worker_first`); every other
 * path is served from the static export in `out/`.
 */
export default {
  async fetch(request: Request, env: Bindings): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/challan") return handleChallan(request, env);
    if (pathname === "/api" || pathname.startsWith("/api/"))
      return apiJson({ error: "not_found" }, 404);
    return env.ASSETS.fetch(request);
  },
};
