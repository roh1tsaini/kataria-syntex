import type { Plugin } from "vite";
import { createDevInstance } from "./api.ts";
import {
  createStateWriter,
  loadDevState,
  resolveDevStatePath,
} from "./state-store.ts";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SKIP_SAVE_PATHS = new Set([
  "/api/auth/logout",
  "/api/auth/dev/session",
  "/api/auth/login/start",
  "/api/auth/login/claim",
  "/api/auth/qr/start",
  "/api/auth/qr/approve",
  "/api/auth/qr/status",
]);

export function devPlugin(): Plugin {
  return {
    name: "threads-local-dev",
    apply: "serve",
    configureServer(server) {
      const instance = createDevInstance();
      const api = instance.app;
      const stateFile = resolveDevStatePath();
      const writer = stateFile
        ? createStateWriter(stateFile, instance.exportState)
        : null;
      if (stateFile) {
        const loaded = loadDevState(stateFile);
        if (loaded) instance.importState(loaded.snapshot);
      }
      if (writer) {
        const flushSync = () => {
          void writer.flush();
        };
        server.httpServer?.once("close", flushSync);
      }
      server.middlewares.use((request, response, next) => {
        const path = request.url ?? "/";
        if (path !== "/api" && !path.startsWith("/api/")) return next();
        const pathname = path.split("?")[0] ?? path;
        const method = (request.method ?? "GET").toUpperCase();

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
          const result = await api.request(`http://dev.local${path}`, {
            method,
            headers,
            body: body || undefined,
          });
          if (
            writer &&
            result.status >= 200 &&
            result.status < 300 &&
            MUTATING_METHODS.has(method) &&
            !SKIP_SAVE_PATHS.has(pathname)
          ) {
            writer.scheduleSave();
          }
          const cookies = result.headers.getSetCookie();
          const authVersion = result.headers.get("X-Auth-Version");
          response.writeHead(result.status, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            ...(authVersion ? { "X-Auth-Version": authVersion } : {}),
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
