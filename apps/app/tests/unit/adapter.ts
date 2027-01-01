import { configureCore, type PlatformAdapter } from "@kataria-syntex/app-core";

/** A fresh installation for each test; no browser storage or native keychain. */
export function testAdapter(overrides: Partial<PlatformAdapter> = {}) {
  const values = new Map<string, string>();
  const adapter: PlatformAdapter = {
    host: "web",
    apiBaseUrl: "https://app.example.invalid",
    appVersion: "0.69",
    storage: {
      get: (key) => values.get(key) ?? null,
      set: (key, value) => {
        values.set(key, value);
      },
      delete: (key) => {
        values.delete(key);
      },
    },
    readToken: async () => null,
    writeToken: async () => {},
    onNetworkChange: () => () => {},
    printPdf: async () => {},
    sharePdf: async () => "done",
    ...overrides,
  };
  configureCore(adapter);
  return { adapter, values };
}

export function deferred<T>() {
  let resolve: (value: T) => void = () => {
    throw new Error("Not initialized");
  };
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
