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

function configureMotion(reduced: boolean, styles: Record<string, string>) {
  const matchMedia = (query: string) => ({
    matches: reduced && /reduce/.test(query),
  });
  const getComputedStyle = () => ({
    getPropertyValue: (name: string) => styles[name] ?? "",
  });
  setGlobal("window", { matchMedia });
  setGlobal("document", {
    documentElement: {},
    defaultView: { getComputedStyle },
  });
}

afterEach(() => {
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
