import { afterEach, describe, expect, test } from "bun:test";
import {
  getCrossfadeTiming,
  getMotionTiming,
  parseTransitionLocation,
  planPageTransition,
} from "./motion";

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
  "--duration-sheet-exit": "170ms",
  "--ease-morph": "var(--ease-out)",
  "--ease-exit": "cubic-bezier(0.32, 0, 0.67, 0)",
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

  test("pins the curve to the job each kind does", () => {
    configureMotion(false, STYLES);
    // Leaving is not arriving backwards: a toast or a list ghost on its way
    // out takes the exit curve, and so does a real sheet morph leaving. Only
    // an arrival rides the surface curve.
    expect(getMotionTiming("exit")).toEqual({
      duration: 120,
      easing: "cubic-bezier(0.32, 0, 0.67, 0)",
    });
    expect(getMotionTiming("sheet")).toEqual({
      duration: 170,
      easing: "cubic-bezier(0.32, 0, 0.67, 0)",
    });
    expect(getMotionTiming("enter")).toEqual({
      duration: 180,
      easing: "cubic-bezier(0.16, 1, 0.3, 1)",
    });
  });

  // The production CSS minifier rewrites `200ms` to `.2s`, so every built
  // bundle hands this parser a leading dot instead of a leading zero.
  test("reads the durations a CSS minifier writes", () => {
    for (const [css, ms] of [
      [".2s", 200],
      [".18s", 180],
      [".1s", 100],
      ["0.2s", 200],
      ["200ms", 200],
      ["0s", 0],
      ["1s", 1000],
      ["1.5s", 1500],
    ] as const) {
      configureMotion(false, { ...STYLES, "--duration-morph-open": css });
      attributeChange?.();
      expect({ css, duration: getMotionTiming("enter").duration }).toEqual({
        css,
        duration: ms,
      });
    }
  });

  test("rejects a duration it cannot parse instead of guessing", () => {
    for (const css of [".s", "1.s", "-1s", "s", "1", "200"]) {
      configureMotion(false, { ...STYLES, "--duration-morph-open": css });
      attributeChange?.();
      expect({ css, duration: getMotionTiming("enter").duration }).toEqual({
        css,
        duration: 0,
      });
    }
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

describe("planPageTransition", () => {
  const wide = { phone: false, reduced: false };
  const phone = { phone: true, reduced: false };

  test("returns null when the layer is unchanged", () => {
    expect(planPageTransition("/orders", "/orders", wide)).toBeNull();
    expect(
      planPageTransition("/orders?list=open", "/orders?list=done", wide),
    ).toBeNull();
    expect(planPageTransition("/orders#row-3", "/orders", wide)).toBeNull();
    expect(planPageTransition("/orders/", "/orders", phone)).toBeNull();
  });

  test("a section change outside settings is not a layer change", () => {
    expect(
      planPageTransition("/orders?section=a", "/orders?section=b", wide),
    ).toBeNull();
  });

  test("a route change morphs size with a scroll reset on wide", () => {
    expect(planPageTransition("/orders", "/challans", wide)).toEqual({
      kind: "morph",
      resetScroll: true,
    });
  });

  test("a route change swaps instantly with a scroll reset on phone", () => {
    expect(planPageTransition("/orders", "/challans", phone)).toEqual({
      kind: "instant",
      resetScroll: true,
    });
  });

  test("a route change wins over an open task layer", () => {
    expect(planPageTransition("/job-work?task=a", "/orders", phone)).toEqual({
      kind: "instant",
      resetScroll: true,
    });
  });

  test("a wide task change swaps instantly without a scroll reset", () => {
    expect(planPageTransition("/job-work", "/job-work?task=a", wide)).toEqual({
      kind: "instant",
      resetScroll: false,
    });
    expect(
      planPageTransition("/job-work?task=a", "/job-work?task=b", wide),
    ).toEqual({ kind: "instant", resetScroll: false });
    expect(planPageTransition("/job-work?task=a", "/job-work", wide)).toEqual({
      kind: "instant",
      resetScroll: false,
    });
  });

  test("a wide settings section change swaps instantly", () => {
    expect(
      planPageTransition("/settings", "/settings?section=profile", wide),
    ).toEqual({ kind: "instant", resetScroll: false });
    expect(
      planPageTransition(
        "/settings?section=profile",
        "/settings?section=account",
        wide,
      ),
    ).toEqual({ kind: "instant", resetScroll: false });
  });

  test("a wide entry change swaps instantly", () => {
    expect(
      planPageTransition("/challans?entry=a", "/challans?entry=b", wide),
    ).toEqual({ kind: "instant", resetScroll: false });
  });

  test("a phone task layer going deeper pushes", () => {
    expect(planPageTransition("/job-work", "/job-work?task=a", phone)).toEqual({
      kind: "push",
      resetScroll: false,
    });
    expect(
      planPageTransition("/job-work?task=a", "/job-work?task=a,b", phone),
    ).toEqual({ kind: "push", resetScroll: false });
    expect(
      planPageTransition("/settings", "/settings?section=profile", phone),
    ).toEqual({ kind: "push", resetScroll: false });
  });

  test("a phone task layer going shallower pops", () => {
    expect(
      planPageTransition("/job-work?task=a,b", "/job-work?task=a", phone),
    ).toEqual({ kind: "pop", resetScroll: false });
    expect(planPageTransition("/job-work?task=a", "/job-work", phone)).toEqual({
      kind: "pop",
      resetScroll: false,
    });
  });

  test("a same-depth phone layer change swaps instantly", () => {
    expect(
      planPageTransition("/job-work?task=a", "/job-work?task=b", phone),
    ).toEqual({ kind: "instant", resetScroll: false });
    expect(
      planPageTransition("/challans?entry=a", "/challans?entry=b", phone),
    ).toEqual({ kind: "instant", resetScroll: false });
    expect(
      planPageTransition(
        "/settings?section=profile",
        "/settings?section=account",
        phone,
      ),
    ).toEqual({ kind: "instant", resetScroll: false });
  });

  test("a floating sheet is not a page layer on phone or wide", () => {
    expect(
      planPageTransition("/", "/?sheet=order_status:ord-2", phone),
    ).toBeNull();
    expect(
      planPageTransition("/?sheet=order_status:ord-2", "/", phone),
    ).toBeNull();
    expect(
      planPageTransition("/", "/?sheet=order_status:ord-2", wide),
    ).toBeNull();
    expect(
      planPageTransition("/?sheet=order_status:ord-2", "/", wide),
    ).toBeNull();
  });

  test("a floating sheet never changes the depth of an open layer", () => {
    expect(
      planPageTransition(
        "/?task=check:raw-1",
        "/?task=check:raw-1&sheet=order_status:ord-2",
        phone,
      ),
    ).toBeNull();
    expect(
      planPageTransition(
        "/?task=check:raw-1&sheet=order_status:ord-2",
        "/?task=check:raw-1",
        phone,
      ),
    ).toBeNull();
    expect(
      planPageTransition(
        "/?task=check:raw-1&sheet=order_status:ord-2",
        "/?task=check:raw-1",
        wide,
      ),
    ).toBeNull();
  });

  test("a sheet never hides a real layer push or pop on phone", () => {
    expect(
      planPageTransition(
        "/?sheet=order_status:ord-2",
        "/?task=check:raw-1",
        phone,
      ),
    ).toEqual({ kind: "push", resetScroll: false });
    expect(
      planPageTransition(
        "/?task=check:raw-1",
        "/?sheet=order_status:ord-2",
        phone,
      ),
    ).toEqual({ kind: "pop", resetScroll: false });
  });

  test("a masters form sheet is not a page layer on phone or wide", () => {
    expect(
      planPageTransition(
        "/masters?list=company",
        "/masters?list=company&task=form:demo-company",
        phone,
      ),
    ).toBeNull();
    expect(
      planPageTransition(
        "/masters?list=company&task=form:demo-company",
        "/masters?list=company",
        phone,
      ),
    ).toBeNull();
    expect(
      planPageTransition(
        "/masters?list=company",
        "/masters?list=company&task=form",
        phone,
      ),
    ).toBeNull();
    expect(
      planPageTransition(
        "/masters?list=company&task=form:demo-company",
        "/masters?list=company&task=form:demo-party",
        phone,
      ),
    ).toBeNull();
    expect(
      planPageTransition(
        "/masters?list=company",
        "/masters?list=company&task=form:demo-company",
        wide,
      ),
    ).toBeNull();
    expect(
      planPageTransition(
        "/masters?list=company&task=form:demo-company",
        "/masters?list=company",
        wide,
      ),
    ).toBeNull();
    // Leaving the register for another route is still a page change.
    expect(
      planPageTransition(
        "/masters?list=company&task=form:demo-company",
        "/orders",
        phone,
      ),
    ).toEqual({ kind: "instant", resetScroll: true });
  });

  test("reduced motion always swaps instantly", () => {
    expect(
      planPageTransition("/orders", "/challans", {
        phone: false,
        reduced: true,
      }),
    ).toEqual({ kind: "instant", resetScroll: true });
    expect(
      planPageTransition("/job-work", "/job-work?task=a", {
        phone: false,
        reduced: true,
      }),
    ).toEqual({ kind: "instant", resetScroll: false });
    expect(
      planPageTransition("/job-work?task=a,b", "/job-work", {
        phone: true,
        reduced: true,
      }),
    ).toEqual({ kind: "instant", resetScroll: false });
  });
});

describe("parseTransitionLocation", () => {
  function expectedFromUrl(href: string) {
    const url = new URL(href, "http://localhost");
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const task = url.searchParams.get("task")?.trim() ?? "";
    const entry = url.searchParams.get("entry")?.trim() ?? "";
    const section =
      pathname === "/settings"
        ? (url.searchParams.get("section")?.trim() ?? "")
        : "";
    const taskDepth = task
      ? task.split(",").filter(Boolean).length
      : entry
        ? 1
        : 0;
    return {
      pathname,
      layerKey: `${pathname}|s=${section}|t=${task || entry}`,
      depth: taskDepth + (section ? 1 : 0),
    };
  }

  test("a floating sheet sits outside the page layers", () => {
    expect(parseTransitionLocation("/?sheet=order_status:ord-2").depth).toBe(0);
    expect(
      parseTransitionLocation("/?task=check:raw-1&sheet=order_status:ord-2")
        .depth,
    ).toBe(1);
  });

  test("a masters form task stays outside the page layers in both parsers", () => {
    for (const href of [
      "/masters?list=company&task=form:demo-company",
      "/masters?list=company&task=form",
      "/masters?list=company&task=form%3Ademo-company",
      "/masters?list=company&ta%73k=form:demo-company",
    ]) {
      expect(parseTransitionLocation(href)).toEqual({
        pathname: "/masters",
        layerKey: "/masters|s=|t=",
        depth: 0,
      });
    }
    expect(
      planPageTransition(
        "/masters?list=company",
        "/masters?list=company&ta%73k=form:demo-company",
        { phone: true, reduced: false },
      ),
    ).toBeNull();
  });

  test("matches new URL on encoded dot-segments", () => {
    for (const href of [
      "/raw/%2e%2e/settings",
      "/raw/%2e%2e/settings?section=profile",
      "/raw/%2E/orders?task=a",
    ]) {
      expect(parseTransitionLocation(href)).toEqual(expectedFromUrl(href));
    }
    expect(parseTransitionLocation("/raw/%2e%2e/settings").pathname).toBe(
      "/settings",
    );
    expect(
      planPageTransition("/raw/%2e%2e/settings", "/settings", {
        phone: false,
        reduced: false,
      }),
    ).toBeNull();
    expect(
      planPageTransition("/raw/%2e%2e/settings", "/settings?section=profile", {
        phone: true,
        reduced: false,
      }),
    ).toEqual({ kind: "push", resetScroll: false });
  });

  test("matches new URL on special path characters", () => {
    for (const href of [
      "/orders/a b",
      "/orders/a%20b",
      "/orders/café",
      "/orders/a;b,c",
      "/orders///",
      "/orders/\tlist",
    ]) {
      expect(parseTransitionLocation(href)).toEqual(expectedFromUrl(href));
    }
  });

  test("matches new URL when query strings contain tabs or line breaks", () => {
    for (const href of [
      "/job-work?task=a\tb",
      "/job-work?ta\tsk=a",
      "/settings?sec\rtion=profile\n&task=a\r,b",
      "/challans?en\ntry=item-1",
    ]) {
      expect(parseTransitionLocation(href)).toEqual(expectedFromUrl(href));
    }
    expect(
      planPageTransition("/job-work", "/job-work?ta\tsk=a", {
        phone: true,
        reduced: false,
      }),
    ).toEqual({ kind: "push", resetScroll: false });
  });
});
