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
}[] = [
  { value: "tokyo", label: "Tokyo" },
  { value: "solar-blue", label: "Solar Blue" },
  { value: "matcha", label: "Matcha" },
  { value: "nord", label: "Nord" },
  { value: "graphite", label: "Graphite" },
];

/** Base body text in pixels; 16 px is 100 percent scale. */
export const BASE_TEXT_SIZE = 16;
export const MIN_TEXT_SIZE = 12;
export const MAX_TEXT_SIZE = 20;
export const TEXT_SIZE_STEP = 1;
export const DEFAULT_TEXT_SIZE = BASE_TEXT_SIZE;
/** Every size the Text size dropdown offers, in pixels. */
export const TEXT_SIZE_OPTIONS = [12, 13, 14, 15, 16, 17, 18, 19, 20] as const;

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
  haptics: "kataria-haptics.v1",
} as const;

type Option<T extends string> = {
  value: T;
  label: string;
};

export const CONTRASTS: readonly Option<Contrast>[] = [
  { value: "standard", label: "Standard" },
  { value: "high", label: "High" },
  { value: "max", label: "Maximum" },
];

export const BORDER_CONTRASTS: readonly Option<BorderContrast>[] = [
  { value: "subtle", label: "Subtle" },
  { value: "standard", label: "Standard" },
  { value: "strong", label: "Strong" },
  { value: "bold", label: "Bold" },
];

export const CONTRAST_COLORS: readonly Option<ContrastColor>[] = [
  { value: "default", label: "Default" },
  { value: "neutral", label: "Neutral" },
  { value: "primary", label: "Theme" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
  { value: "amber", label: "Amber" },
  { value: "rose", label: "Rose" },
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
    parsed <= MAX_TEXT_SIZE
    ? parsed
    : DEFAULT_TEXT_SIZE;
}

/** Rounds any requested size to the nearest whole pixel inside the range. */
export function snapTextSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TEXT_SIZE;
  const stepped = Math.round(value / TEXT_SIZE_STEP) * TEXT_SIZE_STEP;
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

const parseHapticsEnabled = (value: string | null): boolean =>
  value !== "false";

type AppearanceValues = {
  theme: Theme;
  skin: Skin;
  textSize: number;
  contrast: Contrast;
  borderContrast: BorderContrast;
  contrastColor: ContrastColor;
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
  root.style.setProperty(
    "--text-scale",
    String(values.textSize / BASE_TEXT_SIZE),
  );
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

function storedHapticsEnabled(enabled: boolean): string | null {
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
