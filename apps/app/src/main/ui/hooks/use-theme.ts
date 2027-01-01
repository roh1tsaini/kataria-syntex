import { useMemo, useSyncExternalStore } from "react";
import { syncNativeAppearance, normalizeColorHex } from "@/lib/platform";
import {
  APPEARANCE_KEYS,
  DEFAULT_HAPTICS_ENABLED,
  applyAppearance,
  isHapticsEnabled,
  parseContrast,
  parseSkin,
  parseTextSize,
  parseThemePreference,
  resolveTheme,
  snapTextSize,
  storedContrast,
  storedTextSize,
  subscribeHaptics,
  type Skin,
  type Theme,
  type ThemePreference,
} from "@/ui/lib/appearance";

export { SKINS } from "@/ui/lib/appearance";
export type { Skin, ThemePreference };

const THEME_KEY = APPEARANCE_KEYS.theme;
const SKIN_KEY = APPEARANCE_KEYS.skin;
const TEXT_SIZE_KEY = APPEARANCE_KEYS.textSize;
const CONTRAST_KEY = APPEARANCE_KEYS.contrast;
const listeners = new Set<() => void>();
const systemMode = window.matchMedia("(prefers-color-scheme: dark)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const noAnimatePreferences = window.matchMedia(
  "(forced-colors: active), (prefers-contrast: more)",
);

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

let preference = parseThemePreference(read(THEME_KEY));
let skin = parseSkin(read(SKIN_KEY));
let textSize = parseTextSize(read(TEXT_SIZE_KEY));
let contrast = parseContrast(read(CONTRAST_KEY));
let theme: Theme = resolveTheme(preference, systemMode.matches);
type ViewTransitionLike = {
  finished: Promise<void>;
  skipTransition: () => void;
};
type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
};
let activeTransition: ViewTransitionLike | undefined;

function emit() {
  listeners.forEach((listener) => listener());
}

function syncThemeBackground() {
  const root = document.documentElement;
  const background = getComputedStyle(root)
    .getPropertyValue("--background")
    .trim();
  if (!background) return false;
  const themeColor = document.getElementById("app-theme-color");
  document.getElementById("app-theme-color-dark")?.remove();
  themeColor?.setAttribute("content", background);
  themeColor?.removeAttribute("media");
  root.style.removeProperty("background-color");
  syncNativeAppearance(theme, background, resolvedColor("--card"), preference);
  return true;
}

/** Color syntaxes a token value can carry once the browser has computed it.
 *  Anything else (`var(...)`, an unset token) needs the probing element. */
const COLOR_VALUE = /^(#|rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color\()/i;

/** A color token resolved to a plain color string the desktop host accepts,
 *  whatever contrast mix produced it. Undefined when it cannot be read. */
function resolvedColor(token: string): string | undefined {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim();
  // A plain color needs no element; a mixed one is read from a probe.
  if (COLOR_VALUE.test(value)) {
    const direct = normalizeColorHex(value);
    if (direct) return direct;
  }
  const body = document.body;
  if (!body) return undefined;
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.color = `var(${token})`;
  body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  if (!color) return undefined;
  return normalizeColorHex(color) ?? color;
}

function apply() {
  theme = resolveTheme(preference, systemMode.matches);
  applyAppearance(document.documentElement, {
    theme,
    skin,
    textSize,
    contrast,
  });

  // Report the destination token; an interpolating body color can still be
  // the previous theme. Development styles may arrive after module startup.
  if (!syncThemeBackground()) requestAnimationFrame(syncThemeBackground);
}

/** Ends a light and dark switch where it is going. */
function endModeTransition() {
  document.documentElement.removeAttribute("data-mode-transition");
  const transition = activeTransition;
  activeTransition = undefined;
  try {
    transition?.skipTransition();
  } catch {
    // The transition already finished or was skipped.
  }
}

/** Crossfades a picture of the outgoing page into the incoming one on the
 *  compositor. A browser without view transitions changes at once. */
function applyThemeWithMotion() {
  const root = document.documentElement;
  const start = (document as ViewTransitionDocument).startViewTransition;
  endModeTransition();
  if (
    resolveTheme(preference, systemMode.matches) === theme ||
    typeof start !== "function" ||
    document.visibilityState !== "visible" ||
    reducedMotion.matches ||
    noAnimatePreferences.matches
  ) {
    apply();
    return;
  }
  root.toggleAttribute("data-mode-transition", true);
  try {
    const transition = start.call(document, apply);
    activeTransition = transition;
    void transition.finished.finally(() => {
      if (activeTransition !== transition) return;
      activeTransition = undefined;
      root.removeAttribute("data-mode-transition");
      syncThemeBackground();
    });
  } catch {
    endModeTransition();
    apply();
  }
}

function persist(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // State remains usable for the current window when storage is unavailable.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function initTheme() {
  apply();
}

systemMode.addEventListener("change", () => {
  if (preference !== "system") return;
  applyThemeWithMotion();
  emit();
});

/** Applies a change that takes the page over from a light and dark switch: it
 *  lands at once on the new palette. */
function applyPalette() {
  endModeTransition();
  apply();
}

// Follow reduced-motion and contrast preferences while a switch is in flight.
for (const query of [reducedMotion, noAnimatePreferences])
  query.addEventListener("change", (event) => {
    if (event.matches) applyPalette();
  });

window.addEventListener("storage", (event) => {
  if (event.key === null) {
    preference = parseThemePreference(read(THEME_KEY));
    skin = parseSkin(read(SKIN_KEY));
    textSize = parseTextSize(read(TEXT_SIZE_KEY));
    contrast = parseContrast(read(CONTRAST_KEY));
  } else if (event.key === THEME_KEY) {
    preference = parseThemePreference(event.newValue);
  } else if (event.key === SKIN_KEY) {
    skin = parseSkin(event.newValue);
  } else if (event.key === TEXT_SIZE_KEY) {
    textSize = parseTextSize(event.newValue);
  } else if (event.key === CONTRAST_KEY) {
    contrast = parseContrast(event.newValue);
  } else return;
  if (event.key === THEME_KEY || event.key === null) applyThemeWithMotion();
  else if (event.key === TEXT_SIZE_KEY) apply();
  else applyPalette();
  emit();
});

function setTheme(next: ThemePreference) {
  preference = next;
  persist(THEME_KEY, next === "system" ? null : next);
  applyThemeWithMotion();
  emit();
}

function setSkin(next: Skin) {
  skin = parseSkin(next);
  persist(SKIN_KEY, skin);
  applyPalette();
  emit();
}

function toggleTheme() {
  setTheme(theme === "dark" ? "light" : "dark");
}

function setTextSize(next: number) {
  textSize = snapTextSize(next);
  persist(TEXT_SIZE_KEY, storedTextSize(textSize));
  apply();
  emit();
}

function setContrast(next: number) {
  contrast = parseContrast(String(next));
  persist(CONTRAST_KEY, storedContrast(contrast));
  applyPalette();
  emit();
}

/**
 * Appearance actions. They are module functions, so their identity is
 * stable across renders and they also work outside React.
 */
export const appearanceActions = {
  setTheme,
  setSkin,
  toggleTheme,
  setTextSize,
  setContrast,
} as const;

/** The saved appearance as one snapshot, for code outside React. */
export function getAppearance() {
  return {
    theme,
    preference,
    skin,
    textSize,
    contrast,
  };
}

function useStoreValue<T>(value: () => T) {
  return useSyncExternalStore(subscribe, value, value);
}

export function useHapticsEnabled(): boolean {
  return useSyncExternalStore(
    subscribeHaptics,
    isHapticsEnabled,
    () => DEFAULT_HAPTICS_ENABLED,
  );
}

export function useTheme() {
  const currentTheme = useStoreValue(() => theme);
  const currentPreference = useStoreValue(() => preference);
  const currentSkin = useStoreValue(() => skin);
  const currentTextSize = useStoreValue(() => textSize);
  const currentContrast = useStoreValue(() => contrast);
  // One value per appearance change: a fresh object literal on every render
  // re-ran every consumer effect that lists the theme it reads.
  return useMemo(
    () => ({
      theme: currentTheme,
      preference: currentPreference,
      skin: currentSkin,
      textSize: currentTextSize,
      contrast: currentContrast,
      ...appearanceActions,
    }),
    [
      currentTheme,
      currentPreference,
      currentSkin,
      currentTextSize,
      currentContrast,
    ],
  );
}
