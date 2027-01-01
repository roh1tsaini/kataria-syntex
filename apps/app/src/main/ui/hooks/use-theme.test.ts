import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import {
  APPEARANCE_KEYS,
  DEFAULT_TEXT_SIZE,
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  TEXT_SIZE_STEP,
  applyAppearance,
  parseContrast,
  parseSkin,
  parseTextSize,
  parseThemePreference,
  resolveTheme,
  snapTextSize,
} from "@/ui/lib/appearance";

// ── A minimal browser stand-in: storage, the root element and listeners ────

type StorageListener = (event: {
  key: string | null;
  newValue: string | null;
}) => void;

const stored = new Map<string, string>();
const attributes = new Map<string, string>();
const classes = new Set<string>();
const styles = new Map<string, string>();
const storageListeners: StorageListener[] = [];

const root = {
  dataset: new Proxy({} as Record<string, string>, {
    set(_target, name, value) {
      const attribute = `data-${String(name).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
      attributes.set(attribute, String(value));
      return true;
    },
    get(_target, name) {
      const attribute = `data-${String(name).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
      return attributes.get(attribute);
    },
  }),
  style: {
    colorScheme: "",
    setProperty: (name: string, value: string) => styles.set(name, value),
    removeProperty: (name: string) => styles.delete(name),
  },
  classList: {
    toggle: (name: string, force: boolean) => {
      if (force) classes.add(name);
      else classes.delete(name);
      return force;
    },
  },
  setAttribute: (name: string, value: string) => attributes.set(name, value),
  removeAttribute: (name: string) => attributes.delete(name),
  hasAttribute: (name: string) => attributes.has(name),
  toggleAttribute: (name: string, force: boolean) => {
    if (force) attributes.set(name, "");
    else attributes.delete(name);
    return force;
  },
  querySelectorAll: () => [],
};

function createCanvasColorContext(): { fillStyle: string } {
  let current = "#000000";
  const hexColor = /^#[0-9a-f]{6}$/i;
  const namedColors: Record<string, string> = {
    black: "#000000",
    white: "#ffffff",
    red: "#ff0000",
  };
  return {
    get fillStyle() {
      return current;
    },
    set fillStyle(raw: string) {
      const value = raw.trim().toLowerCase();
      if (hexColor.test(value)) {
        current = value;
      } else if (value in namedColors) {
        current = namedColors[value];
      } else if (/^rgba\(/i.test(value)) {
        current = value;
      }
    },
  };
}

const canvasColorContext = createCanvasColorContext();

const media = { matches: false, addEventListener: () => undefined };
const saved = {
  window: Reflect.get(globalThis, "window"),
  document: Reflect.get(globalThis, "document"),
  localStorage: Reflect.get(globalThis, "localStorage"),
  getComputedStyle: Reflect.get(globalThis, "getComputedStyle"),
  requestAnimationFrame: Reflect.get(globalThis, "requestAnimationFrame"),
};
Object.assign(globalThis, {
  window: {
    matchMedia: () => media,
    addEventListener: (type: string, listener: StorageListener) => {
      if (type === "storage") storageListeners.push(listener);
    },
  },
  document: {
    documentElement: root,
    visibilityState: "visible",
    getElementById: () => null,
    createElement: (tag: string) =>
      tag === "canvas"
        ? {
            getContext: (kind: string) =>
              kind === "2d" ? canvasColorContext : null,
          }
        : {},
  },
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, String(value)),
    removeItem: (key: string) => stored.delete(key),
  },
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
  requestAnimationFrame: () => 0,
});

// Values saved before boot, some valid and some not.
stored.set(APPEARANCE_KEYS.textSize, "18");
stored.set(APPEARANCE_KEYS.contrast, "200");

const theme = await import("./use-theme");
const { normalizeColorHex } = await import("@/lib/platform");
theme.initTheme();
const bootAttributes = new Map(attributes);
const bootScale = styles.get("--text-scale");
const actions = theme.appearanceActions;

afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) Reflect.deleteProperty(globalThis, name);
    else Reflect.set(globalThis, name, value);
  }
});

function fireStorage(key: string | null, newValue: string | null) {
  if (key !== null) {
    if (newValue === null) stored.delete(key);
    else stored.set(key, newValue);
  }
  for (const listener of storageListeners) listener({ key, newValue });
}

describe("appearance values", () => {
  test("text size accepts only whole pixel sizes from 12 px to 20 px", () => {
    expect([MIN_TEXT_SIZE, MAX_TEXT_SIZE, TEXT_SIZE_STEP]).toEqual([12, 20, 1]);
    expect(DEFAULT_TEXT_SIZE).toBe(16);
    for (const value of ["12", "16", "20"])
      expect(parseTextSize(value)).toBe(Number(value));
    for (const value of [null, "", "large", "11", "21", "15.5", "125", "90"])
      expect(parseTextSize(value)).toBe(16);
    expect(snapTextSize(13.4)).toBe(13);
    expect(snapTextSize(13.5)).toBe(14);
    expect(snapTextSize(10)).toBe(12);
    expect(snapTextSize(400)).toBe(20);
    expect(snapTextSize(Number.NaN)).toBe(16);
  });

  test("contrast and modes fall back to their defaults", () => {
    expect(parseContrast("150")).toBe(150);
    expect(parseContrast("200")).toBe(200);
    expect(parseContrast("50")).toBe(50);
    for (const value of [null, "", "max", "25", "110", "225", "Infinity"])
      expect(parseContrast(value)).toBe(100);
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("auto")).toBe("system");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(parseSkin("green")).toBe("green");
    expect(parseSkin("unknown")).toBe("threads");
  });

  test("applyAppearance writes attributes in place and clears defaults", () => {
    const attrs = new Map<string, string>();
    const cls = new Set<string>();
    const vars = new Map<string, string>();
    const target = {
      dataset: {} as Record<string, string | undefined>,
      style: {
        colorScheme: "",
        setProperty: (name: string, value: string) => vars.set(name, value),
      },
      classList: {
        toggle: (name: string, force: boolean) => {
          if (force) cls.add(name);
          else cls.delete(name);
          return force;
        },
      },
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      removeAttribute: (name: string) => attrs.delete(name),
      toggleAttribute: (name: string, force: boolean) => {
        if (force) attrs.set(name, "");
        else attrs.delete(name);
        return force;
      },
    };
    applyAppearance(target, {
      theme: "dark",
      skin: "slate",
      textSize: 18,
      contrast: 150,
    });
    expect(target.dataset).toEqual({ skin: "slate", textSize: "18" });
    expect(vars.get("--text-scale")).toBe("1.125");
    expect(attrs.has("data-text-large")).toBe(true);
    expect(vars.get("--contrast-level")).toBe("0.5");
    expect(attrs.get("data-contrast")).toBe("high");
    expect(cls.has("dark")).toBe(true);
    expect(target.style.colorScheme).toBe("dark");

    applyAppearance(target, {
      theme: "light",
      skin: "indigo",
      textSize: 16,
      contrast: 100,
    });
    expect(attrs.size).toBe(0);
    expect(cls.has("dark")).toBe(false);
    expect(target.style.colorScheme).toBe("light");
    expect(vars.get("--text-scale")).toBe("1");
  });
});

describe("theme store", () => {
  beforeEach(() => {
    actions.setContrast(100);
    actions.setTextSize(DEFAULT_TEXT_SIZE);
  });

  test("boot applies valid saved values and ignores invalid ones", () => {
    expect(bootAttributes.get("data-text-size")).toBe("18");
    expect(bootAttributes.has("data-text-large")).toBe(true);
    expect(bootScale).toBe("1.125");
    expect(bootAttributes.get("data-contrast")).toBe("max");
  });

  test("contrast persists and its default removes the key", () => {
    actions.setContrast(150);
    expect(stored.get(APPEARANCE_KEYS.contrast)).toBe("150");
    expect(attributes.get("data-contrast")).toBe("high");
    expect(theme.getAppearance()).toMatchObject({
      contrast: 150,
    });

    actions.setContrast(100);
    expect(stored.has(APPEARANCE_KEYS.contrast)).toBe(false);
    expect(attributes.has("data-contrast")).toBe(false);
  });

  test("a soft contrast keeps its level without a raised attribute", () => {
    actions.setContrast(50);
    expect(styles.get("--contrast-level")).toBe("-0.5");
    expect(attributes.has("data-contrast")).toBe(false);
  });

  test("text size snaps, persists and resets to 16 px by removing the key", () => {
    actions.setTextSize(17.6);
    expect(theme.getAppearance().textSize).toBe(18);
    expect(stored.get(APPEARANCE_KEYS.textSize)).toBe("18");
    expect(attributes.get("data-text-size")).toBe("18");
    expect(styles.get("--text-scale")).toBe("1.125");
    actions.setTextSize(MAX_TEXT_SIZE + TEXT_SIZE_STEP);
    expect(theme.getAppearance().textSize).toBe(20);
    actions.setTextSize(DEFAULT_TEXT_SIZE);
    expect(theme.getAppearance().textSize).toBe(16);
    expect(stored.has(APPEARANCE_KEYS.textSize)).toBe(false);
    expect(attributes.has("data-text-large")).toBe(false);
  });

  test("another tab's changes apply here and invalid values fall back", () => {
    fireStorage(APPEARANCE_KEYS.contrast, "125");
    expect(attributes.get("data-contrast")).toBe("high");

    // A cleared storage area (key null) re-reads every value.
    stored.clear();
    fireStorage(null, null);
    expect(theme.getAppearance()).toMatchObject({
      textSize: 16,
      contrast: 100,
    });
    expect(attributes.has("data-contrast")).toBe(false);
  });
});

describe("normalizeColorHex", () => {
  test("accepts hex, rgb and true black while rejecting invalid or translucent colors", () => {
    expect(normalizeColorHex("#1a2b3c")).toBe("#1a2b3c");
    expect(normalizeColorHex("#1A2B3C")).toBe("#1a2b3c");
    expect(normalizeColorHex("rgb(10, 20, 30)")).toBe("#0a141e");
    expect(normalizeColorHex("#000000")).toBe("#000000");
    expect(normalizeColorHex("rgb(0, 0, 0)")).toBe("#000000");
    expect(normalizeColorHex("black")).toBe("#000000");
    expect(normalizeColorHex("not-a-color")).toBeUndefined();
    expect(normalizeColorHex("rgba(0, 0, 0, 0.5)")).toBeUndefined();
  });
});
