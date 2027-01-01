import { afterEach, describe, expect, test } from "bun:test";
import { configureCore } from "./adapter";
import { api, ApiError } from "./api";

const originalFetch = globalThis.fetch;
const stored = new Map<string, string>();

/** A fetch that hangs until its signal aborts, then rejects the way a real
 *  fetch does. `started` resolves once the request is in flight. */
function hangingFetch() {
  let markStarted: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const fetchImpl = ((_input: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      const signal = init?.signal;
      const fail = () => reject(new DOMException("Aborted", "AbortError"));
      markStarted?.();
      if (signal?.aborted) fail();
      else signal?.addEventListener("abort", fail, { once: true });
    })) as typeof fetch;
  return { fetchImpl, started };
}

function configure(fetchImpl: typeof fetch): void {
  configureCore({
    host: "web",
    apiBaseUrl: "",
    appVersion: "1.0.0",
    storage: {
      get: (key) => stored.get(key) ?? null,
      set: (key, value) => void stored.set(key, value),
      delete: (key) => void stored.delete(key),
    },
    readToken: async () => null,
    writeToken: async () => {},
    onNetworkChange: () => () => {},
    printPdf: async () => {},
    sharePdf: async () => "done",
  });
  globalThis.fetch = fetchImpl;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("api aborts", () => {
  test("reports the caller's abort as an AbortError, not a network error", async () => {
    const { fetchImpl, started } = hangingFetch();
    configure(fetchImpl);
    const controller = new AbortController();
    const request = api("/orders", { signal: controller.signal });
    await started;
    controller.abort();
    const failure = await request.then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(DOMException);
    expect((failure as DOMException).name).toBe("AbortError");
  });

  test("classifies the internal timeout abort as a timeout network error", async () => {
    const { fetchImpl } = hangingFetch();
    configure(fetchImpl);
    const failure = await api("/orders", { timeoutMs: 5 }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(0);
    expect((failure as ApiError).code).toBe("timeout");
    // Still a transport failure, so uncertain writes reconcile the same way;
    // only the read retry in the app query client skips this code.
    expect((failure as ApiError).isNetworkError).toBe(true);
  });
});
