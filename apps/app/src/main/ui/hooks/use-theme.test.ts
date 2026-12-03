import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import {
  APPEARANCE_KEYS,
  DEFAULT_TEXT_SIZE,
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  TEXT_SIZE_PRESETS,
  TEXT_SIZE_STEP,
  applyAppearance,
  parseBorderContrast,
  parseContrast,
  parseContrastColor,
  parseSkin,
  parseSolidSurfaces,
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
stored.set(APPEARANCE_KEYS.textSize, "125");
stored.set(APPEARANCE_KEYS.contrast, "max");
stored.set(APPEARANCE_KEYS.borderContrast, "loud");
stored.set(APPEARANCE_KEYS.contrastColor, "rose");
stored.set(APPEARANCE_KEYS.solidSurfaces, "yes");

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
  test("text size accepts only whole 5% steps from 90% to 150%", () => {
    expect([MIN_TEXT_SIZE, MAX_TEXT_SIZE, TEXT_SIZE_STEP]).toEqual([
      90, 150, 5,
    ]);
    expect(DEFAULT_TEXT_SIZE).toBe(100);
    for (const value of ["90", "125", "150"])
      expect(parseTextSize(value)).toBe(Number(value));
    for (const value of [null, "", "large", "88", "155", "105.5", "92"])
      expect(parseTextSize(value)).toBe(100);
    expect(snapTextSize(112)).toBe(110);
    expect(snapTextSize(113)).toBe(115);
    expect(snapTextSize(10)).toBe(90);
    expect(snapTextSize(400)).toBe(150);
    expect(snapTextSize(Number.NaN)).toBe(100);
    for (const preset of TEXT_SIZE_PRESETS)
      expect(parseTextSize(String(preset))).toBe(preset);
  });

  test("contrast choices fall back to their defaults", () => {
    expect(parseContrast("high")).toBe("high");
    expect(parseContrast("max")).toBe("max");
    expect(parseContrast("maximum")).toBe("standard");
    expect(parseContrast(null)).toBe("standard");
    expect(parseBorderContrast("bold")).toBe("bold");
    expect(parseBorderContrast("thick")).toBe("standard");
    expect(parseContrastColor("primary")).toBe("primary");
    expect(parseContrastColor("purple")).toBe("default");
    expect(parseSolidSurfaces("true")).toBe(true);
    expect(parseSolidSurfaces("1")).toBe(false);
    expect(parseSolidSurfaces(null)).toBe(false);
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("light")).toBe("light");
    expect(parseThemePreference("auto")).toBe("system");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(parseSkin("matcha")).toBe("matcha");
    expect(parseSkin("unknown")).toBe("tokyo");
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
      skin: "nord",
      textSize: 130,
      contrast: "high",
      borderContrast: "bold",
      contrastColor: "amber",
      solidSurfaces: true,
    });
    expect(target.dataset).toEqual({ skin: "nord", textSize: "130" });
    expect(vars.get("--text-scale")).toBe("1.3");
    expect(attrs.has("data-text-large")).toBe(true);
    expect(attrs.get("data-contrast")).toBe("high");
    expect(attrs.get("data-border-contrast")).toBe("bold");
    expect(attrs.get("data-contrast-color")).toBe("amber");
    expect(attrs.get("data-solid-surfaces")).toBe("true");
    expect(cls.has("dark")).toBe(true);
    expect(target.style.colorScheme).toBe("dark");

    applyAppearance(target, {
      theme: "light",
      skin: "tokyo",
      textSize: 100,
      contrast: "standard",
      borderContrast: "standard",
      contrastColor: "default",
      solidSurfaces: false,
    });
    expect(attrs.size).toBe(0);
    expect(cls.has("dark")).toBe(false);
    expect(target.style.colorScheme).toBe("light");
    expect(vars.get("--text-scale")).toBe("1");
  });
});

describe("theme store", () => {
  beforeEach(() => {
    actions.resetContrast();
    actions.resetTextSize();
  });

  test("boot applies valid saved values and ignores invalid ones", () => {
    expect(bootAttributes.get("data-text-size")).toBe("125");
    expect(bootAttributes.has("data-text-large")).toBe(true);
    expect(bootScale).toBe("1.25");
    expect(bootAttributes.get("data-contrast")).toBe("max");
    expect(bootAttributes.has("data-border-contrast")).toBe(false);
    expect(bootAttributes.get("data-contrast-color")).toBe("rose");
    expect(bootAttributes.has("data-solid-surfaces")).toBe(false);
  });

  test("each contrast choice persists and its default removes the key", () => {
    actions.setContrast("high");
    actions.setBorderContrast("strong");
    actions.setContrastColor("blue");
    actions.setSolidSurfaces(true);
    expect(stored.get(APPEARANCE_KEYS.contrast)).toBe("high");
    expect(stored.get(APPEARANCE_KEYS.borderContrast)).toBe("strong");
    expect(stored.get(APPEARANCE_KEYS.contrastColor)).toBe("blue");
    expect(stored.get(APPEARANCE_KEYS.solidSurfaces)).toBe("true");
    expect(attributes.get("data-contrast")).toBe("high");
    expect(attributes.get("data-border-contrast")).toBe("strong");
    expect(attributes.get("data-contrast-color")).toBe("blue");
    expect(attributes.get("data-solid-surfaces")).toBe("true");
    expect(theme.getAppearance()).toMatchObject({
      contrast: "high",
      borderContrast: "strong",
      contrastColor: "blue",
      solidSurfaces: true,
    });

    actions.setContrast("standard");
    actions.setBorderContrast("standard");
    actions.setContrastColor("default");
    actions.setSolidSurfaces(false);
    for (const key of [
      APPEARANCE_KEYS.contrast,
      APPEARANCE_KEYS.borderContrast,
      APPEARANCE_KEYS.contrastColor,
      APPEARANCE_KEYS.solidSurfaces,
    ])
      expect(stored.has(key)).toBe(false);
    for (const name of [
      "data-contrast",
      "data-border-contrast",
      "data-contrast-color",
      "data-solid-surfaces",
    ])
      expect(attributes.has(name)).toBe(false);
  });

  test("Reset contrast clears every contrast choice at once", () => {
    actions.setContrast("max");
    actions.setBorderContrast("subtle");
    actions.setContrastColor("neutral");
    actions.setSolidSurfaces(true);
    actions.resetContrast();
    expect(theme.getAppearance()).toMatchObject({
      contrast: "standard",
      borderContrast: "standard",
      contrastColor: "default",
      solidSurfaces: false,
    });
    expect(
      [...stored.keys()].filter((key) => key.includes("contrast")),
    ).toEqual([]);
    expect(stored.has(APPEARANCE_KEYS.solidSurfaces)).toBe(false);
  });

  test("text size snaps, persists and resets to 100% by removing the key", () => {
    actions.setTextSize(133);
    expect(theme.getAppearance().textSize).toBe(135);
    expect(stored.get(APPEARANCE_KEYS.textSize)).toBe("135");
    expect(attributes.get("data-text-size")).toBe("135");
    expect(styles.get("--text-scale")).toBe("1.35");
    actions.setTextSize(MAX_TEXT_SIZE + TEXT_SIZE_STEP);
    expect(theme.getAppearance().textSize).toBe(150);
    actions.resetTextSize();
    expect(theme.getAppearance().textSize).toBe(100);
    expect(stored.has(APPEARANCE_KEYS.textSize)).toBe(false);
    expect(attributes.has("data-text-large")).toBe(false);
  });

  test("another tab's changes apply here and invalid values fall back", () => {
    fireStorage(APPEARANCE_KEYS.contrast, "high");
    fireStorage(APPEARANCE_KEYS.borderContrast, "bold");
    fireStorage(APPEARANCE_KEYS.contrastColor, "green");
    fireStorage(APPEARANCE_KEYS.solidSurfaces, "true");
    expect(attributes.get("data-contrast")).toBe("high");
    expect(attributes.get("data-border-contrast")).toBe("bold");
    expect(attributes.get("data-contrast-color")).toBe("green");
    expect(attributes.get("data-solid-surfaces")).toBe("true");

    fireStorage(APPEARANCE_KEYS.contrastColor, "purple");
    expect(attributes.has("data-contrast-color")).toBe(false);

    // A cleared storage area (key null) re-reads every value.
    stored.clear();
    fireStorage(null, null);
    expect(theme.getAppearance()).toMatchObject({
      textSize: 100,
      contrast: "standard",
      borderContrast: "standard",
      contrastColor: "default",
      solidSurfaces: false,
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
