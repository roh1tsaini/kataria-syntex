import type { Plugin } from "vite";
import { createDemoApi } from "./api.ts";

export function demoPlugin(): Plugin {
  return {
    name: "kataria-local-demo",
    apply: "serve",
    configureServer(server) {
      const api = createDemoApi({ seed: false });
      server.middlewares.use((request, response, next) => {
        const path = request.url ?? "/";
        if (path !== "/api" && !path.startsWith("/api/")) return next();

        const respond = async () => {
          let body = "";
          for await (const chunk of request) {
            body += String(chunk);
            if (Buffer.byteLength(body) > 65_536) {
              response.writeHead(413, { "Content-Type": "application/json" });
              response.end(JSON.stringify({ error: "invalid_request" }));
              return;
            }
          }
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
          };
          const operationId = request.headers["x-operation-id"];
          const operationCreatedAt = request.headers["x-operation-created-at"];
          if (request.headers.cookie) headers.Cookie = request.headers.cookie;
          if (typeof operationId === "string")
            headers["X-Operation-Id"] = operationId;
          if (typeof operationCreatedAt === "string")
            headers["X-Operation-Created-At"] = operationCreatedAt;
          const result = await api.request(`http://demo.local${path}`, {
            method: request.method,
            headers,
            body: body || undefined,
          });
          const cookies = result.headers.getSetCookie();
          response.writeHead(result.status, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            ...(cookies.length ? { "Set-Cookie": cookies } : {}),
          });
          response.end(await result.text());
        };
        void respond().catch(() => {
          if (!response.headersSent) {
            response.writeHead(500, { "Content-Type": "application/json" });
          }
          response.end(JSON.stringify({ error: "internal_server_error" }));
        });
      });
    },
  };
}
