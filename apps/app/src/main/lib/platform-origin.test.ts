import { describe, expect, test } from "bun:test";
import { httpsApiOrigin, loginQrOrigin } from "./platform";

describe("baked API origin", () => {
  test("a bare host becomes an https origin", () => {
    expect(httpsApiOrigin("app.kataria.test")).toBe("https://app.kataria.test");
    expect(httpsApiOrigin("app.kataria.test/")).toBe(
      "https://app.kataria.test",
    );
    expect(httpsApiOrigin("  app.kataria.test//  ".trim())).toBe(
      "https://app.kataria.test",
    );
  });

  test("an explicit http origin is upgraded, never passed through", () => {
    expect(httpsApiOrigin("http://app.kataria.test")).toBe(
      "https://app.kataria.test",
    );
    expect(httpsApiOrigin("HTTP://app.kataria.test/")).toBe(
      "https://app.kataria.test",
    );
    expect(httpsApiOrigin("http://app.kataria.test:8080")).toBe(
      "https://app.kataria.test:8080",
    );
  });

  test("an https origin keeps its scheme and drops trailing slashes", () => {
    expect(httpsApiOrigin("https://app.kataria.test//")).toBe(
      "https://app.kataria.test",
    );
  });
});

describe("login QR origin", () => {
  test("the web shell compares with the page origin", () => {
    // No VITE_API_URL in a test build, so the base is empty (same-origin) and
    // the page origin is the whole answer.
    const saved = Reflect.get(globalThis, "window") as unknown;
    Reflect.set(globalThis, "window", {
      location: { origin: "https://app.kataria.test" },
    });
    try {
      expect(loginQrOrigin()).toBe("https://app.kataria.test");
    } finally {
      if (saved === undefined) Reflect.deleteProperty(globalThis, "window");
      else Reflect.set(globalThis, "window", saved);
    }
  });
});
