/*
 * Saved appearance preferences: storage keys, allowed values and parsing.
 * Pure and DOM-free so the theme store, its unit tests and the settings page
 * share one definition. public/theme-init.js repeats the same validation
 * before first paint because it cannot import modules.
 */

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";
export type Skin = "tokyo" | "solar-blue" | "matcha" | "nord" | "graphite";
export type Contrast = "standard" | "high" | "max";
export type BorderContrast = "subtle" | "standard" | "strong" | "bold";
export type ContrastColor =
  "default" | "neutral" | "primary" | "blue" | "green" | "amber" | "rose";

const DEFAULT_SKIN: Skin = "tokyo";
export const SKINS: readonly {
  value: Skin;
  label: string;
  description: string;
}[] = [
  { value: "tokyo", label: "Tokyo", description: "Quiet indigo" },
  { value: "solar-blue", label: "Solar Blue", description: "Clear and crisp" },
  { value: "matcha", label: "Matcha", description: "Natural green" },
  { value: "nord", label: "Nord", description: "Cool slate" },
  { value: "graphite", label: "Graphite", description: "Pure essentials" },
];

export const MIN_TEXT_SIZE = 90;
export const MAX_TEXT_SIZE = 150;
export const TEXT_SIZE_STEP = 5;
export const DEFAULT_TEXT_SIZE = 100;
/** One-tap sizes under the text-size slider. */
export const TEXT_SIZE_PRESETS = [90, 100, 115, 130, 150] as const;

export const DEFAULT_CONTRAST: Contrast = "standard";
export const DEFAULT_BORDER_CONTRAST: BorderContrast = "standard";
export const DEFAULT_CONTRAST_COLOR: ContrastColor = "default";
export const DEFAULT_HAPTICS_ENABLED = true;

export const APPEARANCE_KEYS = {
  theme: "kataria-theme",
  skin: "kataria-skin.v1",
  textSize: "kataria-text-size.v1",
  contrast: "kataria-contrast.v1",
  borderContrast: "kataria-border-contrast.v1",
  contrastColor: "kataria-contrast-color.v1",
  solidSurfaces: "kataria-solid-surfaces.v1",
  haptics: "kataria-haptics.v1",
} as const;

type Option<T extends string> = {
  value: T;
  label: string;
  description: string;
};

export const CONTRASTS: readonly Option<Contrast>[] = [
  {
    value: "standard",
    label: "Standard",
    description: "Balanced colors for everyday work.",
  },
  {
    value: "high",
    label: "High",
    description: "Stronger text, clearer edges and solid bars.",
  },
  {
    value: "max",
    label: "Maximum",
    description: "Strongest text and edges for bright screens or tired eyes.",
  },
];

export const BORDER_CONTRASTS: readonly Option<BorderContrast>[] = [
  {
    value: "subtle",
    label: "Subtle",
    description: "Softer, quieter lines between items.",
  },
  {
    value: "standard",
    label: "Standard",
    description: "The theme's own lines.",
  },
  {
    value: "strong",
    label: "Strong",
    description: "Clear lines around cards, fields, tables and rows.",
  },
  {
    value: "bold",
    label: "Bold",
    description: "Strongest and slightly thicker lines.",
  },
];

export const CONTRAST_COLORS: readonly Option<ContrastColor>[] = [
  {
    value: "default",
    label: "Default",
    description: "The theme's own edges and focus ring.",
  },
  {
    value: "neutral",
    label: "Neutral",
    description: "Plain neutral edges and focus ring.",
  },
  {
    value: "primary",
    label: "Theme",
    description: "Edges in the theme's main color.",
  },
  { value: "blue", label: "Blue", description: "Blue edges and focus ring." },
  {
    value: "green",
    label: "Green",
    description: "Green edges and focus ring.",
  },
  {
    value: "amber",
    label: "Amber",
    description: "Amber edges and focus ring.",
  },
  { value: "rose", label: "Rose", description: "Rose edges and focus ring." },
];

function pick<T extends string>(
  options: readonly Option<T>[],
  value: string | null,
  fallback: T,
): T {
  return options.find((option) => option.value === value)?.value ?? fallback;
}

export function parseTextSize(value: string | null): number {
  const parsed = Number(value);
  return value !== null &&
    Number.isInteger(parsed) &&
    parsed >= MIN_TEXT_SIZE &&
    parsed <= MAX_TEXT_SIZE &&
    (parsed - MIN_TEXT_SIZE) % TEXT_SIZE_STEP === 0
    ? parsed
    : DEFAULT_TEXT_SIZE;
}

/** Rounds any requested size to the nearest allowed step inside the range. */
export function snapTextSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TEXT_SIZE;
  const stepped =
    Math.round((value - MIN_TEXT_SIZE) / TEXT_SIZE_STEP) * TEXT_SIZE_STEP +
    MIN_TEXT_SIZE;
  return Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, stepped));
}

export function parseThemePreference(value: string | null): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveTheme(
  preference: ThemePreference,
  systemDark: boolean,
): Theme {
  return preference === "system" ? (systemDark ? "dark" : "light") : preference;
}

export const parseSkin = (value: string | null): Skin =>
  pick(SKINS, value, DEFAULT_SKIN);

export const parseContrast = (value: string | null): Contrast =>
  pick(CONTRASTS, value, DEFAULT_CONTRAST);

export const parseBorderContrast = (value: string | null): BorderContrast =>
  pick(BORDER_CONTRASTS, value, DEFAULT_BORDER_CONTRAST);

export const parseContrastColor = (value: string | null): ContrastColor =>
  pick(CONTRAST_COLORS, value, DEFAULT_CONTRAST_COLOR);

export const parseSolidSurfaces = (value: string | null): boolean =>
  value === "true";

export const parseHapticsEnabled = (value: string | null): boolean =>
  value !== "false";

type AppearanceValues = {
  theme: Theme;
  skin: Skin;
  textSize: number;
  contrast: Contrast;
  borderContrast: BorderContrast;
  contrastColor: ContrastColor;
  solidSurfaces: boolean;
};

type AppearanceRoot = {
  dataset: Record<string, string | undefined>;
  style: {
    colorScheme: string;
    setProperty(name: string, value: string): void;
  };
  classList: { toggle(name: string, force: boolean): boolean };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  toggleAttribute(name: string, force: boolean): boolean;
};

/** Applies validated appearance tokens and attributes to a document root. */
export function applyAppearance(
  root: AppearanceRoot,
  values: AppearanceValues,
) {
  const setOptional = (name: string, value: string | null) => {
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  };
  root.dataset.skin = values.skin;
  root.dataset.textSize = String(values.textSize);
  root.toggleAttribute("data-text-large", values.textSize > DEFAULT_TEXT_SIZE);
  root.style.setProperty("--text-scale", String(values.textSize / 100));
  // Defaults carry no attribute, so each skin's own palette applies as is.
  setOptional(
    "data-contrast",
    values.contrast === DEFAULT_CONTRAST ? null : values.contrast,
  );
  setOptional(
    "data-border-contrast",
    values.borderContrast === DEFAULT_BORDER_CONTRAST
      ? null
      : values.borderContrast,
  );
  setOptional(
    "data-contrast-color",
    values.contrastColor === DEFAULT_CONTRAST_COLOR
      ? null
      : values.contrastColor,
  );
  setOptional("data-solid-surfaces", values.solidSurfaces ? "true" : null);
  root.classList.toggle("dark", values.theme === "dark");
  root.style.colorScheme = values.theme;
}

/** Stored value for a preference; defaults are removed rather than saved. */
export function storedTextSize(size: number): string | null {
  return size === DEFAULT_TEXT_SIZE ? null : String(size);
}

export function storedChoice<T extends string>(
  value: T,
  fallback: T,
): string | null {
  return value === fallback ? null : value;
}

export function storedSolidSurfaces(on: boolean): string | null {
  return on ? "true" : null;
}

export function storedHapticsEnabled(enabled: boolean): string | null {
  return enabled ? null : "false";
}

let hapticsMemory = DEFAULT_HAPTICS_ENABLED;
const hapticsListeners = new Set<() => void>();
let hapticsStorageBound = false;

function readHapticsStorage(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(APPEARANCE_KEYS.haptics);
  } catch {
    return null;
  }
}

function bindHapticsStorage(): void {
  if (
    hapticsStorageBound ||
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function"
  ) {
    return;
  }
  hapticsStorageBound = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== APPEARANCE_KEYS.haptics) return;
    hapticsMemory = parseHapticsEnabled(readHapticsStorage());
    hapticsListeners.forEach((listener) => listener());
  });
}

export function isHapticsEnabled(): boolean {
  try {
    if (typeof localStorage !== "undefined") {
      hapticsMemory = parseHapticsEnabled(
        localStorage.getItem(APPEARANCE_KEYS.haptics),
      );
    }
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
  return hapticsMemory;
}

export function setHapticsEnabled(enabled: boolean): void {
  const next = Boolean(enabled);
  hapticsMemory = next;
  try {
    if (typeof localStorage !== "undefined") {
      const stored = storedHapticsEnabled(next);
      if (stored === null) localStorage.removeItem(APPEARANCE_KEYS.haptics);
      else localStorage.setItem(APPEARANCE_KEYS.haptics, stored);
    }
  } catch {
    // State remains usable in memory when storage is unavailable.
  }
  hapticsListeners.forEach((listener) => listener());
}

export function subscribeHaptics(listener: () => void): () => void {
  bindHapticsStorage();
  hapticsListeners.add(listener);
  return () => {
    hapticsListeners.delete(listener);
  };
}
