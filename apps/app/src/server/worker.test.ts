import { describe, expect, mock, test } from "bun:test";
import type { Env } from "./env";
import { APP_VERSION } from "./lib/app-version";

// Only the Workers runtime has this module; tests/api/print-line.test.ts runs
// the real thing.
mock.module("cloudflare:workers", () => ({ DurableObject: class {} }));
const { default: worker } = await import("./worker");

type WorkerFetch = (
  request: Request,
  env: Env,
  ctx: ExecutionContext,
) => Promise<Response> | Response;

const fetchWorker = worker.fetch as unknown as WorkerFetch;

function envWithAssets() {
  const calls: string[] = [];
  const env = {
    ASSETS: {
      fetch: async (request: Request) => {
        calls.push(new URL(request.url).pathname);
        return new Response("asset");
      },
    },
  } as unknown as Env;
  return { env, calls };
}

const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

describe("worker routing", () => {
  test("only /api and /api/* reach the API app; /apiary stays an asset path", async () => {
    const { env, calls } = envWithAssets();
    const asset = await fetchWorker(
      new Request("https://app.test/apiary"),
      env,
      ctx,
    );
    expect(await asset.text()).toBe("asset");
    expect(calls).toEqual(["/apiary"]);

    const api = await fetchWorker(
      new Request("https://app.test/api/health"),
      env,
      ctx,
    );
    expect(api.status).toBe(200);
    expect(calls).toEqual(["/apiary"]);

    const bare = await fetchWorker(
      new Request("https://app.test/api", {
        headers: { "X-App-Version": APP_VERSION },
      }),
      env,
      ctx,
    );
    expect(bare.status).toBe(404);
    expect(calls).toEqual(["/apiary"]);
  });
});
