import { afterEach, describe, expect, test } from "bun:test";
import { getCrossfadeTiming, getMotionTiming } from "./motion";

const restoreGlobals: (() => void)[] = [];

function setGlobal(name: string, value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true });
  restoreGlobals.push(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

const STYLES: Record<string, string> = {
  "--duration-morph-open": "180ms",
  "--duration-morph-exit": "0.12s",
  "--ease-morph": "var(--ease-out)",
  "--ease-out": "cubic-bezier(0.16, 1, 0.3, 1)",
};

// The module watches the root element once, so the first fake keeps the
// callback the cache is invalidated through.
let attributeChange: (() => void) | null = null;
let styleReads = 0;

class FakeMutationObserver {
  constructor(callback: () => void) {
    attributeChange ??= callback;
  }

  observe() {}
}

function configureMotion(reduced: boolean, styles: Record<string, string>) {
  styleReads = 0;
  const matchMedia = (query: string) => ({
    matches: reduced && /reduce/.test(query),
  });
  const getComputedStyle = () => {
    styleReads += 1;
    return {
      getPropertyValue: (name: string) => styles[name] ?? "",
    };
  };
  setGlobal("window", { matchMedia });
  setGlobal("document", {
    documentElement: {},
    defaultView: { getComputedStyle },
  });
  setGlobal("MutationObserver", FakeMutationObserver);
}

afterEach(() => {
  // Drop cached timings so the next test reads the tokens again.
  attributeChange?.();
  for (const restore of restoreGlobals.splice(0).reverse()) restore();
});

describe("getMotionTiming", () => {
  test("reads the token duration and resolves an easing alias", () => {
    configureMotion(false, STYLES);
    expect(getMotionTiming("enter")).toEqual({
      duration: 180,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
    });
  });

  test("reads a duration written in seconds", () => {
    configureMotion(false, STYLES);
    expect(getMotionTiming("exit").duration).toBe(120);
  });

  test("returns no duration under reduced motion", () => {
    configureMotion(true, STYLES);
    expect(getMotionTiming("enter")).toEqual({ duration: 0, easing: "linear" });
    expect(getMotionTiming("feedback").duration).toBe(0);
  });

  test("returns no duration when the tokens are unavailable", () => {
    configureMotion(false, {});
    expect(getMotionTiming("enter").duration).toBe(0);
  });

  test("caches a resolved timing per kind", () => {
    configureMotion(false, STYLES);
    expect(getMotionTiming("enter").duration).toBe(180);
    const reads = styleReads;
    expect(reads).toBeGreaterThan(0);
    getMotionTiming("enter");
    getMotionTiming("enter");
    expect(styleReads).toBe(reads);
  });

  test("re-reads the tokens after a root appearance change", () => {
    configureMotion(false, STYLES);
    expect(getMotionTiming("enter").duration).toBe(180);
    configureMotion(false, { ...STYLES, "--duration-morph-open": "240ms" });
    // Still the cached number until the root attributes change.
    expect(getMotionTiming("enter").duration).toBe(180);
    attributeChange?.();
    expect(getMotionTiming("enter").duration).toBe(240);
  });

  test("does not cache a missing token", () => {
    configureMotion(false, {});
    expect(getMotionTiming("enter").duration).toBe(0);
    configureMotion(false, STYLES);
    expect(getMotionTiming("enter").duration).toBe(180);
  });

  test("keeps the reduced-motion check live once a timing is cached", () => {
    configureMotion(false, STYLES);
    expect(getMotionTiming("enter").duration).toBe(180);
    configureMotion(true, STYLES);
    expect(getMotionTiming("enter")).toEqual({ duration: 0, easing: "linear" });
  });
});

describe("getCrossfadeTiming", () => {
  test("keeps the token duration under reduced motion", () => {
    configureMotion(true, STYLES);
    expect(getCrossfadeTiming("enter")).toEqual({
      duration: 180,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
    });
  });
});
