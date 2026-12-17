import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  APPEARANCE_KEYS,
  isHapticsEnabled,
  setHapticsEnabled,
  subscribeHaptics,
} from "@/ui/lib/appearance";

const impactCalls: Array<{ style: string }> = [];
const notificationCalls: Array<{ type: string }> = [];
let impactError: Error | null = null;
let notificationError: Error | null = null;

void mock.module("@capacitor/haptics", () => ({
  ImpactStyle: {
    Light: "LIGHT",
    Medium: "MEDIUM",
    Heavy: "HEAVY",
  },
  NotificationType: {
    Success: "SUCCESS",
    Warning: "WARNING",
    Error: "ERROR",
  },
  Haptics: {
    impact: (options: { style: string }) => {
      impactCalls.push(options);
      return impactError ? Promise.reject(impactError) : Promise.resolve();
    },
    notification: (options: { type: string }) => {
      notificationCalls.push(options);
      return notificationError
        ? Promise.reject(notificationError)
        : Promise.resolve();
    },
  },
}));

const haptics = await import("./platform-haptics");

const savedGlobals = {
  window: Reflect.get(globalThis, "window"),
  navigator: Reflect.get(globalThis, "navigator"),
  localStorage: Reflect.get(globalThis, "localStorage"),
};

const stored = new Map<string, string>();
let vibrateCalls: Array<number | number[]> = [];
let vibrateError: Error | null = null;

function setupEnvironment(options: {
  host: "android" | "web" | "electron";
  coarsePointer?: boolean;
  reducedMotion?: boolean;
  hasVibrate?: boolean;
}) {
  const {
    host,
    coarsePointer = false,
    reducedMotion = false,
    hasVibrate = true,
  } = options;

  const windowStub: Record<string, unknown> = {
    matchMedia: (query: string) => ({
      matches:
        (query === "(pointer: coarse)" && coarsePointer) ||
        (query === "(prefers-reduced-motion: reduce)" && reducedMotion),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  };

  if (host === "electron") {
    windowStub.desktop = { platform: "win32" };
  } else if (host === "android") {
    windowStub.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
    };
  }

  Reflect.set(globalThis, "window", windowStub);
  Reflect.set(
    globalThis,
    "navigator",
    hasVibrate
      ? {
          vibrate: (pattern: number | number[]) => {
            if (vibrateError) throw vibrateError;
            vibrateCalls.push(pattern);
            return true;
          },
        }
      : {},
  );
  Reflect.set(globalThis, "localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, String(value)),
    removeItem: (key: string) => stored.delete(key),
  });
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  stored.clear();
  impactCalls.length = 0;
  notificationCalls.length = 0;
  vibrateCalls = [];
  impactError = null;
  notificationError = null;
  vibrateError = null;
  setupEnvironment({ host: "web", coarsePointer: true });
  setHapticsEnabled(true);
});

afterAll(() => {
  for (const [name, value] of Object.entries(savedGlobals)) {
    if (value === undefined) Reflect.deleteProperty(globalThis, name);
    else Reflect.set(globalThis, name, value);
  }
});

describe("haptics preference", () => {
  test("defaults to enabled and persists disabled state under appearance keys", () => {
    expect(isHapticsEnabled()).toBe(true);
    expect(stored.has(APPEARANCE_KEYS.haptics)).toBe(false);

    const events: boolean[] = [];
    const unsubscribe = subscribeHaptics(() => events.push(isHapticsEnabled()));

    setHapticsEnabled(false);
    expect(isHapticsEnabled()).toBe(false);
    expect(stored.get(APPEARANCE_KEYS.haptics)).toBe("false");

    setHapticsEnabled(true);
    expect(isHapticsEnabled()).toBe(true);
    expect(stored.has(APPEARANCE_KEYS.haptics)).toBe(false);
    expect(events).toEqual([false, true]);
    unsubscribe();
  });
});

describe("platform haptics", () => {
  test("Android host routes semantic haptics to Capacitor Haptics plugin", async () => {
    setupEnvironment({ host: "android" });

    haptics.hapticTap();
    haptics.hapticImpact();
    haptics.hapticSuccess();
    haptics.hapticWarning();
    haptics.hapticError();
    await flushMicrotasks();

    expect(impactCalls).toEqual([{ style: "LIGHT" }, { style: "MEDIUM" }]);
    expect(notificationCalls).toEqual([
      { type: "SUCCESS" },
      { type: "WARNING" },
      { type: "ERROR" },
    ]);
    expect(vibrateCalls).toEqual([]);
  });

  test("mobile web with coarse pointer uses navigator.vibrate patterns", () => {
    setupEnvironment({ host: "web", coarsePointer: true });

    haptics.hapticTap();
    haptics.hapticImpact();
    haptics.hapticSuccess();
    haptics.hapticWarning();
    haptics.hapticError();

    expect(vibrateCalls).toEqual([
      10,
      18,
      [12, 40, 12],
      [16, 40, 16],
      [20, 45, 20, 45, 20],
    ]);
    expect(impactCalls).toEqual([]);
    expect(notificationCalls).toEqual([]);
  });

  test("desktop fine-pointer web is a no-op", () => {
    setupEnvironment({ host: "web", coarsePointer: false });

    haptics.hapticTap();
    haptics.hapticImpact();
    haptics.hapticSuccess();
    haptics.hapticWarning();
    haptics.hapticError();

    expect(vibrateCalls).toEqual([]);
    expect(impactCalls).toEqual([]);
    expect(notificationCalls).toEqual([]);
  });

  test("Electron host is a no-op even if coarse pointer or vibrate exists", async () => {
    setupEnvironment({ host: "electron", coarsePointer: true });

    haptics.hapticTap();
    haptics.hapticImpact();
    haptics.hapticSuccess();
    haptics.hapticWarning();
    haptics.hapticError();
    await flushMicrotasks();

    expect(vibrateCalls).toEqual([]);
    expect(impactCalls).toEqual([]);
    expect(notificationCalls).toEqual([]);
  });

  test("Settings toggle off suppresses all haptics on Android and web", async () => {
    setHapticsEnabled(false);

    setupEnvironment({ host: "web", coarsePointer: true });
    haptics.hapticTap();
    haptics.hapticSuccess();
    haptics.hapticError();

    setupEnvironment({ host: "android" });
    haptics.hapticTap();
    haptics.hapticSuccess();
    haptics.hapticError();
    await flushMicrotasks();

    expect(vibrateCalls).toEqual([]);
    expect(impactCalls).toEqual([]);
    expect(notificationCalls).toEqual([]);
  });

  test("reduced motion skips routine taps while keeping important alerts", () => {
    setupEnvironment({
      host: "web",
      coarsePointer: true,
      reducedMotion: true,
    });

    haptics.hapticTap();
    haptics.hapticImpact();
    haptics.hapticSuccess();
    haptics.hapticWarning();
    haptics.hapticError();

    expect(vibrateCalls).toEqual([
      [12, 40, 12],
      [16, 40, 16],
      [20, 45, 20, 45, 20],
    ]);
  });

  test("swallows errors when Capacitor Haptics or navigator.vibrate throws", async () => {
    setupEnvironment({ host: "android" });
    impactError = new Error("impact failed");
    notificationError = new Error("notification failed");

    expect(() => haptics.hapticTap()).not.toThrow();
    expect(() => haptics.hapticError()).not.toThrow();
    await flushMicrotasks();

    setupEnvironment({ host: "web", coarsePointer: true });
    vibrateError = new Error("vibrate blocked");

    expect(() => haptics.hapticTap()).not.toThrow();
    expect(() => haptics.hapticSuccess()).not.toThrow();
  });
});
