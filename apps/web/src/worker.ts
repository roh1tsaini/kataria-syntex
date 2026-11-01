import { handleInquiry } from "./app/api/inquiry/route";
import { handleReady } from "./app/api/health/ready/route";

type Bindings = {
  INQUIRY_DB?: D1Database;
  TURNSTILE_SECRET_KEY?: string;
  STATUS_PROBE_TOKEN?: string;
  ASSETS: Fetcher;
};
export default {
  async fetch(request: Request, env: Bindings): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/api/inquiry" && request.method === "POST")
      return handleInquiry(request, env);
    if (path === "/api/health/ready" && request.method === "GET")
      return handleReady(request, env);
    if (path === "/api" || path.startsWith("/api/"))
      return Response.json(
        { error: "not_found" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    return env.ASSETS.fetch(request);
  },
};
