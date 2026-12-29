import { afterEach, describe, expect, test } from "bun:test";
import {
  acceptedLoginQrOrigins,
  httpsApiOrigin,
  loginQrOrigin,
  loginQrOrigins,
} from "./platform-origin";

const savedUrl = process.env.VITE_API_URL;
const savedDev = process.env.DEV;

function setBakedOrigin(value: string | undefined) {
  if (value === undefined) delete process.env.VITE_API_URL;
  else process.env.VITE_API_URL = value;
}

/** Bun's `import.meta.env` reads `process.env` live, so this is a dev build. */
function setDevBuild(on: boolean) {
  // Bun can default an unset DEV to true, so off is written as empty.
  process.env.DEV = on ? "true" : "";
}

function setWindow(value: unknown) {
  Reflect.set(globalThis, "window", value);
}

afterEach(() => {
  setBakedOrigin(savedUrl);
  if (savedDev === undefined) delete process.env.DEV;
  else process.env.DEV = savedDev;
  Reflect.deleteProperty(globalThis, "window");
});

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
    setWindow({ location: { origin: "https://app.kataria.test" } });
    expect(loginQrOrigin()).toBe("https://app.kataria.test");
  });

  test("a baked origin is normalized the way the server prints it", () => {
    // The APP_URL validators accept capitals and an explicit default port, and
    // the server prints `new URL(...).origin`, so both shapes must collapse to
    // one string here or every scanned code is refused.
    setWindow({ location: { origin: "https://app.kataria.test" } });
    setBakedOrigin("https://App.Kataria.Test:443");
    expect(loginQrOrigin()).toBe("https://app.kataria.test");
    expect(
      new URL("https://app.kataria.test/login/scan/AbCdEf1234").origin,
    ).toBe(loginQrOrigin());
  });
});

describe("accepted login QR origins", () => {
  test("a production build accepts exactly one origin", () => {
    expect(
      acceptedLoginQrOrigins({
        origin: "https://app.kataria.test",
        pageOrigin: "http://localhost:1420",
        dev: false,
      }),
    ).toEqual(["https://app.kataria.test"]);
  });

  test("a development build adds the API port on a loopback page", () => {
    // Electron in development bakes no origin, so its page sits on the Vite
    // port while the development API prints codes for its own port.
    expect(
      acceptedLoginQrOrigins({
        origin: "http://localhost:1420",
        pageOrigin: "http://localhost:1420",
        dev: true,
      }),
    ).toEqual(["http://localhost:1420", "http://localhost:3000"]);
  });

  test("a development build never widens a non-loopback page", () => {
    expect(
      acceptedLoginQrOrigins({
        origin: "https://app.kataria.test",
        pageOrigin: "https://app.kataria.test",
        dev: true,
      }),
    ).toEqual(["https://app.kataria.test"]);
  });

  test("the shell reads the development flag from import.meta.env.DEV", () => {
    setDevBuild(true);
    setBakedOrigin(undefined);
    setWindow({
      location: { origin: "http://localhost:1420", hostname: "localhost" },
    });
    expect(loginQrOrigins()).toEqual([
      "http://localhost:1420",
      "http://localhost:3000",
    ]);
    setDevBuild(false);
    expect(loginQrOrigins()).toEqual(["http://localhost:1420"]);
  });
});
