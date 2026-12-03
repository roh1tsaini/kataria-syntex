import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { RegisterView } from "./use-register-view";

const savedDescriptors = {
  window: Object.getOwnPropertyDescriptor(globalThis, "window"),
  localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
};

function restoreGlobal(
  name: "window" | "localStorage",
  descriptor: PropertyDescriptor | undefined,
) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else Reflect.deleteProperty(globalThis, name);
}

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const counts = { get: 0, set: 0 };
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      counts.get += 1;
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      counts.set += 1;
      store.set(key, String(value));
    },
  };
  return { storage, counts };
}

function setLocalStorage(storage: Storage) {
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
  });
}

Object.defineProperty(globalThis, "window", {
  value: {
    location: { pathname: "", search: "" },
    addEventListener: () => undefined,
  },
  configurable: true,
});

const { useRegisterView } = await import("./use-register-view");

function RegisterViewProbe({
  defaultView,
  onResult,
}: {
  defaultView?: RegisterView;
  onResult: (value: ReturnType<typeof useRegisterView>) => void;
}) {
  onResult(useRegisterView(defaultView));
  return null;
}

function callRegisterView(path: string, defaultView?: RegisterView) {
  let result!: ReturnType<typeof useRegisterView>;
  renderToStaticMarkup(
    createElement(
      MemoryRouter,
      { initialEntries: [path] },
      createElement(RegisterViewProbe, {
        defaultView,
        onResult: (value) => {
          result = value;
        },
      }),
    ),
  );
  return result;
}

beforeEach(() => {
  setLocalStorage(createMemoryStorage().storage);
});

afterAll(() => {
  restoreGlobal("window", savedDescriptors.window);
  restoreGlobal("localStorage", savedDescriptors.localStorage);
});

describe("useRegisterView", () => {
  test("falls back safely when reading the localStorage getter throws SecurityError", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Storage access denied", "SecurityError");
      },
    });

    const first = callRegisterView("/orders");
    expect(first.view).toBe("list");
    expect(() => first.setView("board")).not.toThrow();
    expect(callRegisterView("/orders?view=board").view).toBe("board");
  });

  test("serves cached views without re-reading storage and writes through on setView", () => {
    const firstStorage = createMemoryStorage({
      "register-view:/orders": "board",
    });
    setLocalStorage(firstStorage.storage);

    const initial = callRegisterView("/orders");
    expect(initial.view).toBe("board");
    expect(firstStorage.counts.get).toBe(1);

    const cached = callRegisterView("/orders");
    expect(cached.view).toBe("board");
    expect(firstStorage.counts.get).toBe(1);

    cached.setView("list");
    expect(firstStorage.counts.set).toBe(1);
    expect(firstStorage.storage.getItem("register-view:/orders")).toBe("list");

    const afterWrite = callRegisterView("/orders");
    expect(afterWrite.view).toBe("list");
    // Only our test assertion above read getItem again; the hook hit its cache.
    expect(firstStorage.counts.get).toBe(2);
  });

  test("swapping the localStorage object clears stale cache entries on both readSavedView and setView", () => {
    const storageA = createMemoryStorage({
      "register-view:/orders": "board",
      "register-view:/challans": "board",
    });
    setLocalStorage(storageA.storage);

    const ordersInA = callRegisterView("/orders");
    expect(ordersInA.view).toBe("board");
    expect(callRegisterView("/challans").view).toBe("board");

    // Swapping localStorage before readSavedView invalidates cached entries.
    const storageB = createMemoryStorage({
      "register-view:/orders": "list",
      "register-view:/challans": "board",
    });
    setLocalStorage(storageB.storage);

    expect(callRegisterView("/orders").view).toBe("list");
    expect(storageB.counts.get).toBe(1);
    expect(callRegisterView("/challans").view).toBe("board");
    expect(storageB.counts.get).toBe(2);

    // Swapping localStorage before setView also clears stale entries for other routes.
    const storageC = createMemoryStorage({
      "register-view:/challans": "list",
    });
    setLocalStorage(storageC.storage);

    ordersInA.setView("board");
    expect(storageC.storage.getItem("register-view:/orders")).toBe("board");
    expect(callRegisterView("/orders").view).toBe("board");
    expect(callRegisterView("/challans").view).toBe("list");
    // Only our test assertion on /orders plus the hook read of /challans touched storageC.
    expect(storageC.counts.get).toBe(2);
  });
});
