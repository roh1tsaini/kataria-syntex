import { afterEach, expect, test } from "bun:test";
import { configureCore, type PlatformAdapter } from "../adapter";
import { probeServer, setPlatformOnline, useSync } from "./sync-state";

function configureTransport(
  transport: NonNullable<PlatformAdapter["transport"]>,
) {
  configureCore({
    host: "electron",
    apiBaseUrl: "",
    appVersion: "test",
    storage: {
      get: () => null,
      set: () => {},
      delete: () => {},
    },
    readToken: async () => null,
    writeToken: async () => {},
    onNetworkChange: () => () => {},
    printPdf: async () => {},
    sharePdf: async () => "done",
    transport,
  });
}

const reachable = { status: 200, body: { ok: true }, headers: {} };

afterEach(() => setPlatformOnline(true));

test("overlapping callers share a single health request", async () => {
  let requests = 0;
  configureTransport(async () => {
    requests += 1;
    return reachable;
  });

  const first = probeServer();
  const second = probeServer();
  expect(second).toBe(first);
  expect(await second).toBe(true);
  expect(requests).toBe(1);
});

test("an offline event supersedes an in-flight health response", async () => {
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<typeof reachable>();
  configureTransport(() => {
    started.resolve();
    return response.promise;
  });

  const probe = probeServer();
  await started.promise;
  setPlatformOnline(false);
  response.resolve(reachable);
  expect(await probe).toBe(false);
  expect(useSync.getState().online).toBe(false);
});
