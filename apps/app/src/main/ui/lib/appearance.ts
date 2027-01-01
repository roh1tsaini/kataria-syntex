/*
 * Saved appearance preferences: storage keys, allowed values and parsing.
 * Pure and DOM-free so the theme store, its unit tests and the settings page
 * share one definition. public/theme-init.js repeats the same validation
 * before first paint because it cannot import modules.
 */

export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";
export type Skin =
  | "threads"
  | "indigo"
  | "blue"
  | "teal"
  | "green"
  | "brown"
  | "orange"
  | "pink"
  | "purple"
  | "slate"
  | "black";

const DEFAULT_SKIN: Skin = "threads";
export const SKINS: readonly {
  value: Skin;
  label: string;
}[] = [
  { value: "threads", label: "Threads" },
  { value: "teal", label: "Teal" },
  { value: "indigo", label: "Indigo" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
  { value: "brown", label: "Brown" },
  { value: "orange", label: "Orange" },
  { value: "pink", label: "Pink" },
  { value: "purple", label: "Purple" },
  { value: "slate", label: "Slate" },
  { value: "black", label: "Black" },
];

/** Base body text in pixels; 16 px is 100 percent scale. */
const BASE_TEXT_SIZE = 16;
export const MIN_TEXT_SIZE = 12;
export const MAX_TEXT_SIZE = 20;
export const TEXT_SIZE_STEP = 1;
export const DEFAULT_TEXT_SIZE = BASE_TEXT_SIZE;

/** Contrast is a percentage of the standard look, in fixed steps. */
const DEFAULT_CONTRAST = 100;
export const MIN_CONTRAST = 50;
export const MAX_CONTRAST = 200;
export const CONTRAST_STEP = 25;
export const DEFAULT_HAPTICS_ENABLED = true;

export const APPEARANCE_KEYS = {
  theme: "threads-theme",
  skin: "threads-skin.v1",
  textSize: "threads-text-size.v1",
  contrast: "threads-contrast.v1",
  haptics: "threads-haptics.v1",
} as const;

type Option<T extends string> = {
  value: T;
  label: string;
};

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

/** Accepts only a whole step inside the range; anything else is standard. */
export function parseContrast(value: string | null): number {
  const parsed = Number(value);
  return value !== null &&
    parsed >= MIN_CONTRAST &&
    parsed <= MAX_CONTRAST &&
    parsed % CONTRAST_STEP === 0
    ? parsed
    : DEFAULT_CONTRAST;
}

/** Distance from the standard look: -0.5 at 50 percent, 1 at 200 percent. */
const contrastLevel = (percent: number) =>
  String((percent - DEFAULT_CONTRAST) / 100);

const parseHapticsEnabled = (value: string | null): boolean =>
  value !== "false";

type AppearanceValues = {
  theme: Theme;
  skin: Skin;
  textSize: number;
  contrast: number;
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
  // The level scales every text, edge and fill mix in globals.css. The attribute
  // marks a raised contrast, which also switches a few details on or off.
  root.style.setProperty("--contrast-level", contrastLevel(values.contrast));
  setOptional(
    "data-contrast",
    values.contrast <= DEFAULT_CONTRAST
      ? null
      : values.contrast === MAX_CONTRAST
        ? "max"
        : "high",
  );
  root.classList.toggle("dark", values.theme === "dark");
  root.style.colorScheme = values.theme;
}

/** Stored value for a preference; defaults are removed rather than saved. */
export function storedTextSize(size: number): string | null {
  return size === DEFAULT_TEXT_SIZE ? null : String(size);
}

export function storedContrast(percent: number): string | null {
  return percent === DEFAULT_CONTRAST ? null : String(percent);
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
